import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { chromium } from "@playwright/test";

const root = resolve(fileURLToPath(new URL("../../../packages/runner-mobile/dist/", import.meta.url)));
const mime = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"], [".json", "application/json; charset=utf-8"],
  [".wasm", "application/wasm"], [".tpk", "application/octet-stream"],
]);
const server = createServer((request, response) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname); }
  catch { response.writeHead(400); response.end("bad path"); return; }
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const path = resolve(root, relative);
  if (path !== root && !path.startsWith(`${root}${sep}`)) { response.writeHead(404); response.end("not found"); return; }
  try {
    if (!statSync(path).isFile()) { response.writeHead(404); response.end("not found"); return; }
  } catch { response.writeHead(404); response.end("not found"); return; }
  response.writeHead(200, { "Content-Type": mime.get(extname(path)) ?? "application/octet-stream", "Cache-Control": "no-store" });
  createReadStream(path).pipe(response);
});
async function assertWrongRunTokenRejected() {
  if (process.platform !== "darwin") return;
  const reservation = createServer();
  await new Promise((resolveListen, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", resolveListen);
  });
  const port = reservation.address().port;
  await new Promise((resolveClose, reject) => reservation.close((error) => error ? reject(error) : resolveClose()));
  const serverScript = fileURLToPath(new URL("../apple-host-audio-proof-serve.mjs", import.meta.url));
  const serverProcess = spawn(process.execPath, [serverScript, "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  let pageUrl = null;
  try {
    pageUrl = await new Promise((resolveReady, reject) => {
      const timer = setTimeout(() => reject(new Error(`Apple proof server did not print its run URL: ${output}`)), 10_000);
      serverProcess.stdout.on("data", (chunk) => {
        output += chunk.toString();
        const match = output.match(/Apple proof server: (http:\/\/127\.0\.0\.1:\d+\/\?run=[a-f0-9]{64})/u);
        if (match !== null) { clearTimeout(timer); resolveReady(match[1]); }
      });
      serverProcess.stderr.on("data", (chunk) => { output += chunk.toString(); });
      serverProcess.once("error", (error) => { clearTimeout(timer); reject(error); });
      serverProcess.once("exit", (code) => {
        if (pageUrl === null && code !== null) { clearTimeout(timer); reject(new Error(`Apple proof server exited ${code}: ${output}`)); }
      });
    });
    const runToken = new URL(pageUrl).searchParams.get("run");
    const wrongRunToken = runToken === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
    const metadataUrl = new URL("/__apple-proof-host-metadata.json", pageUrl);
    metadataUrl.searchParams.set("run", wrongRunToken);
    const response = await fetch(metadataUrl);
    const metadata = await response.json();
    assert.equal(response.status, 200);
    assert.equal(metadata.browserIdentity.verified, false);
    assert.match(metadata.browserIdentity.failure, /active server-issued run token/u);
    assert.equal(metadata.browserIdentity.runToken, undefined);
    assert.equal(JSON.stringify(metadata).includes(runToken), false, "a wrong-run request must not disclose the active token");
  } finally {
    if (serverProcess.exitCode === null && serverProcess.signalCode === null) {
      const exited = once(serverProcess, "exit");
      serverProcess.kill("SIGTERM");
      await exited;
    }
  }
}

let browser;
try {
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "domcontentloaded" });
  await page.locator("#apple-audio-proof-start").click();
  for (let index = 0; index < 10; index += 1) {
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
  }
  await page.keyboard.press("p");
  await page.waitForFunction(() => globalThis.__tkrAppleAudioProofReport?.acceptanceStatus !== undefined,
    undefined, { timeout: 120_000 });
  const report = await page.evaluate(() => globalThis.__tkrAppleAudioProofReport);
  assert.ok(Array.isArray(report.fixtures), `host-neutral collection failed before validation: ${JSON.stringify(report)}`);
  assert.ok(report.fixtures.every(({ status }) => status === "played"), "host-neutral path must validate all seven actual fixture outputs");
  assert.equal(report.unsupportedControl.prepared, false);
  assert.equal(report.unsupportedControl.played, false);
  assert.equal(report.unsupportedControl.observedSilencePeak, 0);
  assert.match(report.unsupportedControl.diagnostic, /format\.unsupported/u);
  assert.equal(report.resultStatus, "fail");
  assert.equal(report.acceptanceStatus, "fail");
  assert.equal(report.hostIdentity.kind, "unsupported-host");
  assert.ok(["Chromium", "Google Chrome"].includes(report.hostIdentity.browserName));
  assert.match(report.hostIdentity.browserVersion, /^\d+(?:\.\d+)+$/u);
  assert.ok(typeof report.hostIdentity.osName === "string" && report.hostIdentity.osName.length > 0);
  assert.ok(report.hostIdentity.osVersion === null || typeof report.hostIdentity.osVersion === "string");
  assert.ok(report.hostIdentity.osVersionSource.length > 0);
  assert.equal(report.hostIdentity.engineName, "Blink");
  assert.equal(report.hostIdentity.webkitVersion, null);
  assert.match(report.hostIdentity.webkitUserAgentToken, /^\d+(?:\.\d+)+$/u);
  assert.notEqual(report.hostIdentity.webkitVersion, report.hostIdentity.webkitUserAgentToken,
    "Chromium's AppleWebKit compatibility token must not be presented as its engine version");
  assert.equal(report.hostIdentityStatus, "unverified");
  assert.match(report.hostIdentityFailure, /diagnostic-only; no production capture-bound Safari/u);
  assert.equal(report.workletAudioEvents.filter(({ kind }) => kind === "load").length >= 7, true);
  assert.deepEqual(pageErrors, []);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#apple-audio-proof-download").click(),
  ]);
  const path = await download.path();
  assert.ok(path);
  const exported = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(JSON.stringify(exported), JSON.stringify(report), "downloaded report must preserve the validated page result");
  await assertWrongRunTokenRejected();
  const manifestResponse = await page.request.get(new URL("/apps/mobile/apple-host-audio-proof.json", page.url()).href);
  assert.equal(manifestResponse.status(), 200);
  const manifest = await manifestResponse.json();
  assert.equal(report.playerSha256, manifest.playerSha256, "unsupported-host reports must preserve the verified player hash");
  assert.equal(report.workletSha256, manifest.workletSha256, "unsupported-host reports must preserve the verified worklet hash");
  console.log(`Chromium proof collector completed ${report.fixtures.length} formats, invalid control and export; Apple eligibility correctly failed closed (${report.hostIdentity.kind}).`);
} finally {
  await browser?.close();
  await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
}
