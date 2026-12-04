import { artworkSourceCodec, createDocumentIdentity, createSceneBuildOwnershipReader, createWorkspaceSceneInputCheck, revalidateNativeRegionBrushCreation, type CheckpointEnvironment, type ProjectLayoutOwner } from "@tk-reawakened/editor-model";
import type { WebProject } from "./index.ts";
import { declaredProjectOwnerForPath } from "./project-owner-resolver.ts";

export function webCheckpointCreationRevalidator(project: WebProject): NonNullable<CheckpointEnvironment["revalidateCreation"]> {
  return async (_policy, targets) => {
    const createdArtwork = targets.find(({ path }) => /\.tkrart$/i.test(path));
    const output = targets.find(({ path }) => /\.tkrtst$/i.test(path));
    if (createdArtwork?.bytes === null || createdArtwork === undefined || output === undefined) {
      throw new Error("The native brush recovery group is incomplete.");
    }
    const parsed = artworkSourceCodec.read(createdArtwork.bytes, createdArtwork.path);
    if (!parsed.ok) throw new Error("The native brush recovery source is invalid.");
    const paths = [
      ...parsed.value.artwork.frames.flatMap((frame) => frame.recipe?.inputs.map(({ sample }) => "source" in sample ? sample.source : sample.file) ?? []),
      output.path,
    ];
    // Retry is fresh intent. Pin current authority through this request, never in a view's mutable path cache.
    const expectedOwner = await declaredProjectOwnerForPath(project, output.path);
    if (expectedOwner?.mainPath === null || expectedOwner?.mainPath === undefined) {
      throw new Error("The native brush files no longer share one declared owning game. Recovery was refused.");
    }
    return revalidateNativeRegionBrushCreation({
      fs: project.services.fs,
      projectFolder: expectedOwner.layout.projectFolder,
      projectId: project.project.id,
      ownership: createSceneBuildOwnershipReader(project.services.fs),
      targets,
      signal: new AbortController().signal,
      checkInputState: createWorkspaceSceneInputCheck(project.workspace, null),
      checkScope: async () => {
        const owners = await Promise.all(paths.map((path) => declaredProjectOwnerForPath(project, path)));
        const first = owners[0];
        if (first === null || first === undefined || first.mainPath === null
          || owners.some((owner) => owner === null || owner.mainPath !== first.mainPath
            || owner.layout.projectFolder !== first.layout.projectFolder)) {
          return "The native brush files no longer share one declared owning game. Recovery was refused.";
        }
        if (expectedOwner.mainPath !== first.mainPath
          || expectedOwner.layout.projectFolder !== first.layout.projectFolder) {
          return "The native brush's declared game owner changed during recovery. Recovery was refused.";
        }
        return null;
      },
      isCurrent: project.isCurrent,
    });
  };
}

export function webCheckpointEnvironment(project: WebProject, allowedKey?: string): CheckpointEnvironment {
  return {
    fs: project.services.fs,
    projectId: project.project.id,
    hash: async (bytes) => [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    newId: () => globalThis.crypto.randomUUID(),
    time: () => new Date().toISOString(),
    guard: async (path, removing) => {
      const key = createDocumentIdentity(project.project.id, path).key;
      const opened = project.workspace.documents().find((doc) => doc.identity.key === key);
      if (opened === undefined) return null;
      const state = opened.getSnapshot();
      return key === allowedKey && !removing && !state.dirty && !state.saving && state.conflict === null ? null : `Save or resolve your work and close ${path} before replacing or removing it.`;
    },
    consent: async (paths) => await project.services.dialogs.ask({ message: "Replace these files?", detail: `${paths.join(", ")}. Original contents will remain in project recovery history.`, choices: [{ id: "replace", label: "Replace" }, { id: "cancel", label: "Cancel" }], cancel: "cancel" }) === "replace",
    revalidateCreation: webCheckpointCreationRevalidator(project),
  };
}
