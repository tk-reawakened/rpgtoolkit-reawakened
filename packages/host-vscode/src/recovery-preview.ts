import * as vscode from "vscode";
import { readTileset } from "@tk-reawakened/core";
import { decodeBackup } from "./document-backup.ts";
import { createRecoveryPreviewProtocol } from "./recovery-preview-protocol.ts";

/** Show the actual retained artwork before the author decides whether to forget this exact copy. */
export async function previewRecoveryCopy(uri: vscode.Uri, backup: Uint8Array): Promise<boolean> {
  const decoded = decodeBackup(backup);
  const parsed = readTileset(decoded.bytes, uri.path);
  if (!parsed.ok || decoded.pending === null) throw new Error("This recovery copy cannot be previewed; it was kept. Open it for review instead.");
  const nonce = [...crypto.getRandomValues(new Uint8Array(18))].map((value) => value.toString(16).padStart(2, "0")).join("");
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(backup)))].map((value) => value.toString(16).padStart(2, "0")).join("");
  const panel = vscode.window.createWebviewPanel("tkr.recoveryPreview", "Recovery copy preview", vscode.ViewColumn.Beside, { enableScripts: true });
  let resolve!: (reviewed: boolean) => void;
  const promise = new Promise<boolean>((done) => { resolve = done; });
  let finished = false;
  const receive = createRecoveryPreviewProtocol(parsed.value, decoded.pending.groupId, digest,
    (message) => Promise.resolve(panel.webview.postMessage(message)), () => { finished = true; panel.dispose(); });
  const listener = panel.webview.onDidReceiveMessage((value: unknown) => receive(value));
  panel.onDidDispose(() => { listener.dispose(); resolve(finished); });
  panel.webview.html = `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
body { font-family: var(--vscode-font-family); padding: 1rem; }
canvas { width: min(60vw, 512px); height: auto; image-rendering: pixelated; background: repeating-conic-gradient(#777 0% 25%, #aaa 0% 50%) 50% / 16px 16px; }
input { width: 7em; } code { overflow-wrap: anywhere; }
</style></head><body>
<h1>Recovery copy preview</h1>
<p>Inspect the retained artwork before deciding whether to forget this copy. This preview does not change the file.</p>
<p id="info"></p><p>Backup fingerprint: <code id="fingerprint"></code></p>
<label for="tile">Tile number</label> <input id="tile" type="number" min="1" value="1">
<p><canvas id="canvas" aria-label="Recovery tile preview"></canvas></p>
<p id="status" role="status"></p><button id="done" disabled>Done reviewing</button>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const tile = document.getElementById('tile'), canvas = document.getElementById('canvas');
const status = document.getElementById('status'), done = document.getElementById('done');
const displayed = () => { vscode.postMessage({ type: 'displayed' }); done.disabled = false; };
window.addEventListener('message', ({data}) => {
  if (data.type === 'info') {
    tile.max = String(data.count); tile.disabled = data.count === 0;
    document.getElementById('info').textContent = data.count + ' tiles; curation group ' + data.group;
    document.getElementById('fingerprint').textContent = data.digest;
    if (data.count === 0) { status.textContent = 'This tileset contains no tiles.'; displayed(); }
    else vscode.postMessage({ type: 'tile', index: 0 });
  } else if (data.type === 'tile') {
    canvas.width = data.width; canvas.height = data.height;
    const image = new ImageData(data.width, data.height);
    for (let x = 0; x < data.width; x++) for (let y = 0; y < data.height; y++) {
      const from = (x * data.height + y) * 4, to = (y * data.width + x) * 4;
      image.data.set(data.rgba.slice(from, from + 4), to);
    }
    canvas.getContext('2d').putImageData(image, 0, 0);
    status.textContent = 'Tile ' + (data.index + 1) + ' of ' + tile.max;
    displayed();
  }
});
tile.addEventListener('change', () => {
  const value = Number(tile.value);
  if (Number.isInteger(value) && value >= 1 && value <= Number(tile.max)) vscode.postMessage({ type: 'tile', index: value - 1 });
  else status.textContent = 'Choose a valid tile number.';
});
done.addEventListener('click', () => vscode.postMessage({ type: 'done' }));
vscode.postMessage({ type: 'ready' });
</script></body></html>`;
  return await promise;
}
