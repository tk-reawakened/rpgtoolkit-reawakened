import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createVscodePlayerHtml } from "@tk-reawakened/host-vscode/testing";
import { chromium, expect, test, type Browser } from "@playwright/test";

// docs/spec/engine/runners.md#vscode-worklet-url. A VS Code webview loads its resources cross-origin; desktop VS Code's
// resource host contains `+`, which a CSP source cannot name. This proves, in Chromium, that the generated game-player
// policy loads exactly the worklet and still blocks a sibling resource script, for both host shapes, and that the
// shipped nonce-only policy failed silently. Two loopback servers stand in for the webview and its resource origin.

const DIST = "/Users/Jo%20Smith/.vscode/extensions/tk-reawakened.editor-1.0.0/dist";
const WORKLET = "registerProcessor('tkr-csp-probe', class extends AudioWorkletProcessor { process() { return true; } });";

type Outcome = { worklet: string; sibling: string; violations: string[] };

let browser: Browser;
let resources: Server;
let pages: Server;
let resourcePort = 0;
let policy = "";

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

test.beforeAll(async () => {
  resources = createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Content-Type", "text/javascript");
    const path = (request.url ?? "").split("?")[0];
    if (path === `${DIST}/audio-worklet.js`) response.end(WORKLET);
    else if (path === `${DIST}/webview.js`) response.end("window.__siblingRan = true;");
    else {
      response.statusCode = 404;
      response.end();
    }
  });
  pages = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><body></body>`);
  });
  resourcePort = await listen(resources);
  await listen(pages);
  // `*.localhost` names resolve to loopback, including the desktop-shaped `file+.vscode-resource` host.
  browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.localhost 127.0.0.1", "--autoplay-policy=no-user-gesture-required"] });
});

test.afterAll(async () => {
  await browser?.close();
  resources?.close();
  pages?.close();
});

/** The policy `createVscodePlayerHtml` writes, so the test exercises the shipped generator. */
function playerPolicy(cspSource: string, workletUrl: string): string {
  const html = createVscodePlayerHtml(cspSource, "http://example.invalid/player.js", "n0nce", workletUrl);
  const match = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html);
  if (match === null) throw new Error("the player HTML has no CSP meta");
  return match[1]!;
}

async function load(csp: string, host: string): Promise<Outcome> {
  policy = csp;
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${(pages.address() as AddressInfo).port}/`);
    return await page.evaluate(async ({ worklet, sibling }) => {
      const violations: string[] = [];
      document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.violatedDirective} ${event.blockedURI}`));
      const context = new AudioContext();
      let workletResult: string;
      try {
        await context.audioWorklet.addModule(worklet);
        new AudioWorkletNode(context, "tkr-csp-probe");
        workletResult = "loaded";
      } catch (error) {
        workletResult = (error as Error).name;
      }
      await new Promise<void>((done) => {
        const script = document.createElement("script");
        script.src = sibling;
        script.onload = script.onerror = () => done();
        document.head.append(script);
      });
      await new Promise((done) => setTimeout(done, 100)); // Let a violation event for the sibling dispatch.
      await context.close();
      return {
        worklet: workletResult,
        sibling: (window as unknown as { __siblingRan?: boolean }).__siblingRan === true ? "ran" : "blocked",
        violations,
      };
    }, { worklet: `http://${host}${DIST}/audio-worklet.js?v=1`, sibling: `http://${host}${DIST}/webview.js` });
  } finally {
    await page.close();
  }
}

for (const shape of ["desktop", "web"] as const) {
  test(`${shape}-shaped resource host: the player policy loads only the exact worklet`, async () => {
    const host = shape === "desktop" ? `file+.vscode-resource.localhost:${resourcePort}` : `localhost:${resourcePort}`;
    const cspSource = shape === "desktop" ? `http://*.localhost:${resourcePort}` : `http://localhost:${resourcePort}`;
    const worklet = `http://${host}${DIST}/audio-worklet.js?v=1`;

    const allowed = await load(playerPolicy(cspSource, worklet), host);
    expect(allowed.worklet, "the generated policy admits the shipped worklet").toBe("loaded");
    expect(allowed.sibling, "another resource script stays blocked").toBe("blocked");
    expect(allowed.violations.some((v) => v.includes("/webview.js"))).toBe(true);

    // Sensitivity: the bare resource origin would have let the sibling run, so the sibling probe can detect widening.
    const widened = await load(playerPolicy(cspSource, worklet).replace("'wasm-unsafe-eval' ", `'wasm-unsafe-eval' ${cspSource} `), host);
    expect(widened.sibling).toBe("ran");

    // The shipped nonce-only policy blocked the worklet silently: AbortError and no violation event for it.
    const shipped = await load(playerPolicy(cspSource, "data:refused"), host);
    expect(shipped.worklet).toBe("AbortError");
    expect(shipped.violations.some((v) => v.includes("audio-worklet.js"))).toBe(false);
  });
}
