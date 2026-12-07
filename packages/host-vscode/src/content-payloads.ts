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
export function newProjectStarters(extensionUri: vscode.Uri | undefined): readonly StarterDefinition[] {
  // Without an extension root there is nowhere to read the payload, so offer the plain catalogue the host can fulfil.
  if (extensionUri === undefined || BUNDLED_DEFERRED_PAYLOADS.length === 0) return STARTER_DEFINITIONS;
  return startersWithTitle(createBundledCatalog(createExtensionPayloadReader(extensionUri)));
}
