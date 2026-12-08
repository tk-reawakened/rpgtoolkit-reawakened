import * as vscode from "vscode";
import { BUNDLED_DEFERRED_PAYLOADS, STARTER_DEFINITIONS, createBundledCatalog, startersWithTitle, type BundledDeferred, type BundledPayloadReader, type StarterDefinition } from "@tk-reawakened/editor-model";

/**
 * Read a released pack's deferred files from this extension's own assets. The build copies them under `dist/content/<asset>`
 * beside the existing `player-assets`, so an installed extension reads them with no network.
 */
export function createExtensionPayloadReader(extensionUri: vscode.Uri): BundledPayloadReader {
  return async (entry: BundledDeferred) => {
    try {
      return await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, "dist", "content", ...entry.asset.split("/")));
    } catch {
      return undefined;
    }
  };
}

/** The starter catalogue this extension offers: the built-in items, with the Demo also carrying the title screen when its payload is shipped. */
export async function newProjectStarters(extensionUri: vscode.Uri): Promise<readonly StarterDefinition[]> {
  if (BUNDLED_DEFERRED_PAYLOADS.length === 0) return STARTER_DEFINITIONS;
  // The payload ships with the extension. If a packaged asset is missing, say so and offer the plain catalogue rather than
  // presenting an item that would fail verification after the creator chose it.
  const warn = (asset: string, problem: string, advice: string): void => {
    // Do not await: a non-modal notification resolves only when dismissed, and the picker must appear immediately. The
    // rejection handler keeps a dismissed/failed notification from becoming an unhandled promise.
    void vscode.window.showWarningMessage(`The BASIC DEMO! title screen is not offered because its content payload is ${problem} (${asset}). ${advice}`).then(undefined, () => undefined);
  };
  for (const entry of BUNDLED_DEFERRED_PAYLOADS) {
    let stat;
    try {
      stat = await vscode.workspace.fs.stat(vscode.Uri.joinPath(extensionUri, "dist", "content", ...entry.asset.split("/")));
    } catch (error) {
      // A missing asset and an unreadable one are different failures; both hide the title, but the warning says which.
      const missing = error instanceof vscode.FileSystemError && error.code === "FileNotFound";
      if (missing) warn(entry.asset, "missing", "Reinstall the extension to restore it.");
      else warn(entry.asset, "unreadable", "Retry, and reinstall the extension if it persists.");
      return STARTER_DEFINITIONS;
    }
    if ((stat.type & vscode.FileType.File) === 0 || stat.size !== entry.bytes) {
      warn(entry.asset, "missing or incomplete", "Reinstall the extension to restore it.");
      return STARTER_DEFINITIONS;
    }
  }
  return startersWithTitle(createBundledCatalog(createExtensionPayloadReader(extensionUri)));
}
