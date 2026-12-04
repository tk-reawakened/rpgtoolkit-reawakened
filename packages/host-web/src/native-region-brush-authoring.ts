import { createNativeRegionBrush, createSceneBuildOwnershipReader, createWorkspaceSceneInputCheck, prepareNativeRegionBrush, reservedFolder, type AnyDocument, type ArtworkSourceDocument, type ProjectLayout, type ProjectLayoutOwner } from "@tk-reawakened/editor-model";
import { platformError, platformOk, type ReadSignal } from "@tk-reawakened/platform-services";
import { beginBrowserSelectionIntent, type BrowserSession, type NativeRegionBrushAuthoring, type NativeRegionBrushCreateRequest } from "@tk-reawakened/editor-ui";
import type { WebProject } from "./index.ts";

export function createWebNativeRegionBrushAuthoring(
  project: WebProject,
  document: AnyDocument,
  main: string | null,
  isDisposed: () => boolean,
  resolveOwner?: (path: string) => Promise<ProjectLayoutOwner | null>,
): NativeRegionBrushAuthoring | null {
  if (document.kind !== "artwork-source") return null;
  const source = document as unknown as ArtworkSourceDocument;
  const session: BrowserSession = project.browserSessionForGame(main);
  const currentOwner = async (path = document.identity.path): Promise<ProjectLayoutOwner | null> => {
    const owner = await resolveOwner?.(path);
    return owner !== null && owner !== undefined && owner.mainPath === main ? owner : null;
  };
  const checkSource = (): string | null => {
    const snapshot = document.getSnapshot();
    if (snapshot.readOnly !== null) return "The artwork source is read-only.";
    if (!project.workspace.documents().includes(document)) return "The artwork source is no longer open.";
    const pending = project.workspace.pendingEdits(document);
    if (snapshot.saving || pending.busy()) return "The artwork source is still saving.";
    if (snapshot.conflict !== null) return "Resolve the artwork source's external conflict before using a native brush.";
    if (snapshot.dirty || pending.holdsDraft()) return "Save or resolve the artwork source's pending edits before using it to create or select a native brush.";
    return null;
  };
  const liveFor = (revision: number, frameId: string, regionId: string): boolean => {
    if (isDisposed() || source.editRevision !== revision || checkSource() !== null) return false;
    const artwork = source.getSnapshot().artwork;
    return artwork.frames.some((frame) => frame.id === frameId && frame.regions.some((region) => region.region === regionId));
  };
  const prepare = async (tilesetPath: string, signal: ReadSignal, layout: ProjectLayout) => {
    const prepared = await prepareNativeRegionBrush({
      projectId: project.project.id,
      projectFolder: layout.projectFolder,
      tilesetPath,
      fs: project.services.fs,
      signal,
      checkInputState: createWorkspaceSceneInputCheck(project.workspace, document.identity.path),
    });
    if (signal.aborted) return platformError("unavailable", "Native brush preparation was cancelled.");
    return prepared.ok ? platformOk(prepared.brush) : platformError("invalid-request", prepared.message);
  };
  return {
    revision: () => source.editRevision,
    async create(request: NativeRegionBrushCreateRequest, signal: ReadSignal) {
      const sourceFailure = checkSource();
      if (sourceFailure !== null) return platformError("unavailable", sourceFailure);
      const accepted = source.getSnapshot();
      const revision = source.editRevision;
      if (request.expectedRevision !== revision) return platformError("unavailable", "The artwork source changed. Choose the region again.");
      if (!liveFor(revision, request.frameId, request.regionId)) return platformError("unavailable", "The selected artwork region is no longer current.");
      if (!project.services.capabilities.has("folderWrite")) return platformError("permission-denied", "This project cannot create native brush files.");
      const owner = await currentOwner(document.identity.path);
      if (owner === null || owner.mainPath === null) return platformError("unavailable", "No declared game owns this artwork source. Native brush creation is unavailable.");
      const layout = owner.layout;
      if (signal.aborted || !liveFor(revision, request.frameId, request.regionId)) return platformError("unavailable", "The artwork source or project changed. Create the brush again.");
      const outputPath = `${reservedFolder(layout, "tiles")}/${request.fileName.trim().replace(/\.tkrtst$/i, "")}.tkrtst`;
      return createNativeRegionBrush({
        fs: project.services.fs,
        projectId: project.project.id,
        layout,
        checkpoints: project.workspace.checkpoints,
        ownership: createSceneBuildOwnershipReader(project.services.fs),
        sourcePath: document.identity.path,
        expectedSourceText: accepted.sourceText,
        frameId: request.frameId,
        regionId: request.regionId,
        fileName: request.fileName,
        signal,
        checkInputState: createWorkspaceSceneInputCheck(project.workspace, document.identity.path),
        checkScope: async () => {
          if (!project.isCurrent()) return "The project was closed, so native brush creation is no longer authorized.";
          const [sourceOwner, outputOwner] = await Promise.all([
            currentOwner(document.identity.path),
            currentOwner(outputPath),
          ]);
          return sourceOwner?.mainPath === owner.mainPath && outputOwner?.mainPath === owner.mainPath
            && sourceOwner.layout.projectFolder === layout.projectFolder && outputOwner.layout.projectFolder === layout.projectFolder
            ? null : "The artwork source or native brush output no longer belongs to the same declared game.";
        },
        isCurrent: () => liveFor(revision, request.frameId, request.regionId),
      });
    },
    async select(tilesetPath: string, signal: ReadSignal) {
      const sourceFailure = checkSource();
      if (sourceFailure !== null) return platformError("unavailable", sourceFailure);
      const intent = beginBrowserSelectionIntent(session);
      const owner = await currentOwner(document.identity.path);
      if (owner === null || owner.mainPath === null) return platformError("unavailable", "No declared game owns this artwork source. Native brush selection is unavailable.");
      const layout = owner.layout;
      if (!intent.isCurrent() || isDisposed() || signal.aborted) return platformError("unavailable", "A newer brush selection was requested.");
      const result = await prepare(tilesetPath, signal, layout);
      if (!result.ok) return result;
      const current = await currentOwner(document.identity.path);
      if (!intent.isCurrent() || isDisposed() || signal.aborted || checkSource() !== null || current?.mainPath !== owner.mainPath || current.layout.projectFolder !== owner.layout.projectFolder) return platformError("unavailable", "The artwork source, owning game or brush selection changed. Select the brush again.");
      const published = intent.publish({
        kind: "tiles",
        path: result.value.tilesetPath,
        reference: result.value.tilesetPath,
        label: result.value.tilesetPath.slice(result.value.tilesetPath.lastIndexOf("/") + 1),
        boardTile: null,
        stamp: { width: result.value.width, height: result.value.height },
      });
      return published ? platformOk(undefined) : platformError("unavailable", "A newer brush selection was requested.");
    },
  };
}
