import assert from "node:assert/strict";
import test from "node:test";
import { createVscodePlayerHtml, vscodeWorkletScriptSource } from "../src/player-html.ts";

// docs/spec/engine/runners.md#vscode-worklet-url: the game player's script-src gains exactly one source, the worklet's
// exact path, and never the bare resource origin.

const DESKTOP_CSP = "https://*.vscode-cdn.net";
const DESKTOP_WORKLET = "https://file%2B.vscode-resource.vscode-cdn.net/Users/Jo%20Smith/.vscode/extensions/tk-reawakened.editor-1.0.0/dist/audio-worklet.js?v=3#x";
const WEB_CSP = "http://localhost:3113";
const WEB_WORKLET = "http://localhost:3113/static/devextensions/dist/audio-worklet.js";

function scriptSrc(html: string): string[] {
  const match = /script-src ([^;]*);/.exec(html);
  assert.ok(match, "the player policy has a script-src directive");
  return match[1]!.split(" ");
}

test("a valid resource host is named exactly, with the worklet's exact path", () => {
  assert.equal(vscodeWorkletScriptSource(WEB_CSP, WEB_WORKLET), WEB_WORKLET);
});

test("desktop's '+' host uses the matching cspSource pattern, still with the exact path and no query", () => {
  assert.equal(
    vscodeWorkletScriptSource(DESKTOP_CSP, DESKTOP_WORKLET),
    "https://*.vscode-cdn.net/Users/Jo%20Smith/.vscode/extensions/tk-reawakened.editor-1.0.0/dist/audio-worklet.js",
  );
});

test("the policy adds exactly one source beyond the nonce and wasm-unsafe-eval, and never the bare origin", () => {
  for (const [csp, worklet] of [[DESKTOP_CSP, DESKTOP_WORKLET], [WEB_CSP, WEB_WORKLET]] as const) {
    const sources = scriptSrc(createVscodePlayerHtml(csp, `${WEB_CSP}/player.js`, "n0nce", worklet));
    assert.deepEqual(sources.slice(0, 2), ["'nonce-n0nce'", "'wasm-unsafe-eval'"]);
    assert.equal(sources.length, 3);
    assert.ok(sources[2]!.endsWith("/dist/audio-worklet.js"), sources[2]);
    assert.ok(!sources.includes(csp), "the bare resource origin is never a script source");
  }
});

test("unwritable or unmatched worklet URLs add no source", () => {
  const refused = [
    [DESKTOP_CSP, "https://file%2B.vscode-resource.vscode-cdn.net/a;b/audio-worklet.js"],
    [DESKTOP_CSP, "https://file%2B.vscode-resource.vscode-cdn.net/a,b/audio-worklet.js"],
    [DESKTOP_CSP, "https://file%2B.vscode-resource.vscode-cdn.net/it's/audio-worklet.js"],
    [DESKTOP_CSP, "https://file%2B.vscode-resource.vscode-cdn.net/a&quot;b/audio-worklet.js"],
    [DESKTOP_CSP, "https://file%2B.vscode-resource.vscode-cdn.net/dist/"],
    [DESKTOP_CSP, "https://file%2B.vscode-resource.example.net/dist/audio-worklet.js"],
    [DESKTOP_CSP, "http://file%2B.vscode-resource.vscode-cdn.net/dist/audio-worklet.js"],
    ["https://*.vscode-cdn.net:8443", "https://file%2B.vscode-resource.vscode-cdn.net/dist/audio-worklet.js"],
    [WEB_CSP, "blob:http://localhost:3113/0f1e"],
    [WEB_CSP, "data:text/javascript,1"],
    [WEB_CSP, "http://user:pw@localhost:3113/dist/audio-worklet.js"],
    [WEB_CSP, "not a url"],
  ] as const;
  for (const [csp, worklet] of refused) {
    assert.equal(vscodeWorkletScriptSource(csp, worklet), null, worklet);
    assert.deepEqual(scriptSrc(createVscodePlayerHtml(csp, `${WEB_CSP}/player.js`, "n", worklet)), ["'nonce-n'", "'wasm-unsafe-eval'"], worklet);
  }
});
