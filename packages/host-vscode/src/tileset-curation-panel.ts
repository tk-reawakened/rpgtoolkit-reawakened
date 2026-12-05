import * as vscode from "vscode";
import type { CurationRequest, TilesetCurationPort } from "@tk-reawakened/editor-model";
import { releaseVscodeTilesetCurationPort } from "./tileset-curation-host.ts";
import { handleTilesetCurationBridgeRequest, type TilesetCurationBridgeResponse } from "./tileset-curation-bridge.ts";

export function openVscodeTilesetCurationPanel(
  context: vscode.ExtensionContext,
  html: (webview: vscode.Webview, context: vscode.ExtensionContext, surface: "tileset-curation") => string,
  port: TilesetCurationPort,
  initialRequest: CurationRequest,
): vscode.WebviewPanel {
  const panel = vscode.window.createWebviewPanel("tkr.tilesetCuration", "Curate Tileset", vscode.ViewColumn.Beside, {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")],
  });
  let disposed = false;
  let hasSnapshot = false;
  let pending: Promise<TilesetCurationBridgeResponse | null> | null = null;
  panel.webview.onDidReceiveMessage(async (value: unknown) => {
    if (disposed || typeof value !== "object" || value === null || !("type" in value)) return;
    if (value.type === "tileset-curation-close") { panel.dispose(); return; }
    if (value.type === "ready") {
      // The webview may be recreated while the initial review is still being prepared.
      await pending;
      if (disposed) return;
      const request: CurationRequest = hasSnapshot ? { action: "recovery-list" } : initialRequest;
      await panel.webview.postMessage({ type: "tileset-curation-initialize", initialRequest: request });
      return;
    }
    if (value.type !== "tileset-curation") return;
    const dispatch = handleTilesetCurationBridgeRequest(value, port, () => !disposed);
    pending = dispatch;
    const response = await dispatch;
    if (pending === dispatch) pending = null;
    if (response !== null) {
      hasSnapshot ||= response.result.ok;
      await panel.webview.postMessage(response);
    }
  });
  panel.onDidDispose(() => { disposed = true; releaseVscodeTilesetCurationPort(port); });
  panel.webview.html = html(panel.webview, context, "tileset-curation");
  return panel;
}
