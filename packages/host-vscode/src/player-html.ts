const CSP_HOST = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/;
const CSP_HOST_SOURCE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(\*\.)?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)(?::(\d+|\*))?\/?$/;
// RFC 3986 path characters, minus the ones a CSP source expression or the HTML attribute holding it cannot carry
// (`'`, `,`, `;`, `&`); anything else must already be percent-encoded.
const CSP_PATH = /^\/(?:[A-Za-z0-9\-._~!$()*+=:@/]|%[0-9A-Fa-f]{2})*$/;

/**
 * The one `script-src` source that lets the game player load its AudioWorklet module, or `null` when none can be written
 * safely (docs/spec/engine/runners.md#vscode-worklet-url, ADR 0047 amendment).
 *
 * The source is always the worklet's exact path, without query or fragment, so no other resource file becomes a script
 * source. Its host part is the URL's own origin when that host is a valid CSP host; desktop VS Code's resource host
 * (`file+.vscode-resource.vscode-cdn.net`) is not, so the matching `cspSource` host pattern is used instead.
 */
export function vscodeWorkletScriptSource(cspSource: string, workletUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(workletUrl);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username !== "" || url.password !== "") return null;
  const path = url.pathname;
  if (path.endsWith("/") || !CSP_PATH.test(path)) return null;
  const scheme = url.protocol.slice(0, -1);
  if (CSP_HOST.test(url.hostname)) return `${scheme}://${url.hostname}${url.port === "" ? "" : `:${url.port}`}${path}`;
  const host = url.hostname.toLowerCase();
  for (const token of cspSource.split(/\s+/)) {
    const match = CSP_HOST_SOURCE.exec(token);
    if (match === null) continue;
    const [, tokenScheme = "", wildcard, tokenHost = "", tokenPort] = match;
    if (tokenScheme.toLowerCase() !== scheme) continue;
    const pattern = tokenHost.toLowerCase();
    if (wildcard === undefined ? host !== pattern : !host.endsWith(`.${pattern}`)) continue;
    if (tokenPort === undefined ? url.port !== "" : tokenPort !== "*" && tokenPort !== url.port) continue;
    return `${token.replace(/\/$/, "")}${path}`;
  }
  return null;
}

/** VS Code player presentation; diagnostics overlay the game without changing host geometry. */
export function createVscodePlayerHtml(cspSource: string, playerUrl: string, nonce: string, workletUrl: string): string {
  const worklet = vscodeWorkletScriptSource(cspSource, workletUrl);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'${worklet === null ? "" : ` ${worklet}`}; style-src 'unsafe-inline'; img-src ${cspSource} data: blob:; media-src ${cspSource} blob:; worker-src blob: ${cspSource}; connect-src ${cspSource}; font-src ${cspSource} data:;"><title>Running game</title><style>:root{color-scheme:dark}body{box-sizing:border-box;margin:0;height:100dvh;overflow:hidden;background:#111;color:#ddd;font:13px/1.4 ui-monospace,monospace;display:grid;grid-template-rows:minmax(0,1fr)}#stage{position:relative;display:grid;place-items:center;min-height:0;overflow:hidden}canvas{image-rendering:pixelated;display:block;width:100%;height:100%;background:#000;touch-action:none}#spinner[hidden]{display:none}#spinner{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}#spinner:before{content:"";width:36px;height:36px;border:4px solid #ffffff40;border-top-color:white;border-radius:50%;animation:spin .9s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}#report{position:fixed;z-index:10;left:0;right:0;bottom:0;max-height:30dvh;overflow:auto;padding:8px 12px;background:#000c;margin:0}pre{margin:8px 12px 12px;white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body data-tkr-host="vscode"><div id="stage"><canvas id="screen" width="640" height="480" tabindex="0" aria-label="Game screen"></canvas><div id="spinner" role="status" aria-label="Loading" hidden></div></div><pre id="report" hidden>Starting game…</pre><script nonce="${nonce}" src="${playerUrl}"></script></body></html>`;
}
