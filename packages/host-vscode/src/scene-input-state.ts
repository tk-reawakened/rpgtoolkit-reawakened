import * as vscode from "vscode";
import { foldPath } from "@tk-reawakened/core";
import type { SceneInputStateCheck } from "@tk-reawakened/editor-model";
import { relativeToWorkspace } from "./launch-prompts.ts";

export function vscodeSceneInputCheck(root: vscode.Uri, acceptedScenePath: string | null): SceneInputStateCheck {
  const accepted = acceptedScenePath === null ? null : foldPath(acceptedScenePath);
  return (paths) => {
    const inputs = new Set(Array.from(paths, foldPath));
    const unsettled = (uri: vscode.Uri): string | null => {
      const path = relativeToWorkspace(root, uri);
      return path !== undefined && foldPath(path) !== accepted && inputs.has(foldPath(path)) ? path : null;
    };
    for (const document of vscode.workspace.textDocuments) {
      if (!document.isDirty) continue;
      const path = unsettled(document.uri);
      if (path !== null) return { ok: false, message: `${path} has unsaved edits. Save it before building.` };
    }
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (!tab.isDirty || !(tab.input instanceof vscode.TabInputCustom)) continue;
        const path = unsettled(tab.input.uri);
        if (path !== null) return { ok: false, message: `${path} has unsaved edits. Save it before building.` };
      }
    }
    return { ok: true };
  };
}

/** Native cancellation follows workspace removal and the requesting document's revision. */
export function vscodeSceneRead(root: vscode.Uri, isCurrent: (() => boolean) | null) {
  const controller = new AbortController();
  const check = (): void => {
    if (!vscode.workspace.workspaceFolders?.some(({ uri }) => uri.toString() === root.toString()) || isCurrent !== null && !isCurrent()) controller.abort();
  };
  const subscriptions = [vscode.workspace.onDidChangeWorkspaceFolders(check), vscode.workspace.onDidChangeTextDocument(check)];
  check();
  return { signal: controller.signal, dispose() { for (const subscription of subscriptions) subscription.dispose(); controller.abort(); } };
}
