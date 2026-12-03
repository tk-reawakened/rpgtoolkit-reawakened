import { documentId, foldId } from "@tk-reawakened/native-data";
import type { DocumentWorkspace } from "./workspace.ts";

/** A headless build has no open authoring state; hosts check their live documents again before publishing. */
export type SceneInputStateCheck = (paths: Iterable<string>) => { readonly ok: true } | { readonly ok: false; readonly message: string };

export function createWorkspaceSceneInputCheck(workspace: Pick<DocumentWorkspace, "documents" | "pendingEdits">, acceptedScenePath: string | null): SceneInputStateCheck {
  const identity = (path: string): string => foldId(documentId(path));
  const accepted = acceptedScenePath === null ? null : identity(acceptedScenePath);
  return (paths) => {
    const inputs = new Set(Array.from(paths, identity));
    for (const document of workspace.documents()) {
      const path = identity(document.identity.path);
      if (path === accepted || !inputs.has(path)) continue;
      const state = document.getSnapshot();
      const pending = workspace.pendingEdits(document);
      if (state.dirty || state.conflict !== null || pending.busy() || pending.holdsDraft()) {
        return { ok: false, message: `${document.identity.path} has unsaved or unresolved edits. Save it before building.` };
      }
    }
    return { ok: true };
  };
}
