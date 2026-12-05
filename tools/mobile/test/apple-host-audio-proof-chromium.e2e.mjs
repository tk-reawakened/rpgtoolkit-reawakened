import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { chromium } from "@playwright/test";
import { readAppleProofAssetSnapshot, serveAppleProofSnapshotAsset } from "../apple-host-audio-proof-assets.mjs";
import { validateAppleCompressedAudioProof } from "../compressed-audio-proof.mjs";
import { createHash } from "node:crypto";
import { reviewAppleAudioAttestation } from "../apple-audio-attestation.mjs";

const root = resolve(fileURLToPath(new URL("../../../packages/runner-mobile/dist/", import.meta.url)));
const assetSnapshot = readAppleProofAssetSnapshot(root);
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
  if (serveAppleProofSnapshotAsset(response, relative, assetSnapshot)) return;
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
  await context.addInitScript(() => {
    const NativeAudioWorkletNode = globalThis.AudioWorkletNode;
    globalThis.AudioWorkletNode = class extends NativeAudioWorkletNode {
      constructor(audioContext, processorName, options) {
        super(audioContext, processorName, options);
        if (processorName !== "tkr-wasm-source-probe") return;
        const port = this.port;
        const postMessage = port.postMessage.bind(port);
        port.addEventListener("message", (event) => {
          if (event.data?.kind === "audio-events") globalThis.__tkrLastGoodAudioSnapshot = event.data;
        });
        port.postMessage = (message, ...transfer) => {
          if (message === "audio-events" && globalThis.__tkrFailNextAudioPoll === true) {
            globalThis.__tkrFailNextAudioPoll = false;
            globalThis.__tkrAudioPollFailed = true;
            return;
          }
          postMessage(message, ...transfer);
        };
      }
    };
  });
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
  assert.equal(report.collectionStatus, "complete");
  const { platform: _observedPlatform, ...validationInputs } = report;
  const revalidated = validateAppleCompressedAudioProof({ ...validationInputs, records: report.workletAudioEvents });
  assert.deepEqual(revalidated.fixtures, report.fixtures, "saved observations must reproduce the fixture validation");
  const forgedSafari = structuredClone(report);
  forgedSafari.hostIdentity = { kind: "unverified-host", observedHostPlatform: "macos-safari", browserName: "Safari", browserVersion: "27.2", osVersion: "27.2", userAgent: "Mozilla/5.0 AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15", webdriver: false, automationHints: [], browserIdentity: { preflightVerified: true, preflightPageRuntimeAuthenticated: true, binding: "preflight-only-active-safari-page-runtime-nonce-challenge", frontmostBundleId: "com.apple.Safari", runToken: "a".repeat(64), safariVersion: "27.2", currentTabUrl: `http://127.0.0.1:4176/?run=${"a".repeat(64)}`, requestedPageUrl: `http://127.0.0.1:4176/?run=${"a".repeat(64)}` } };
  const bytes = Buffer.from(JSON.stringify(forgedSafari));
  const attestation = { reportSha256: createHash("sha256").update(bytes).digest("hex"), confirmed: true, operator: "test operator", host: "macos-safari", osVersion: "27.2", osBuild: "test-os-build", appVersion: "27.2", appBuild: "test-build", buildDirectory: root };
  assert.equal(reviewAppleAudioAttestation(bytes, attestation).status, "operator-attested");
  assert.throws(() => reviewAppleAudioAttestation(bytes, { ...attestation, reportSha256: "0".repeat(64) }), /digest/);
  assert.throws(() => reviewAppleAudioAttestation(bytes, { ...attestation, confirmed: false }), /confirmation/);
  const actualBytes = Buffer.from(JSON.stringify(report));
  assert.throws(() => reviewAppleAudioAttestation(actualBytes, { ...attestation, reportSha256: createHash("sha256").update(actualBytes).digest("hex") }), /complete non-automated capture required/);
  const invalidProvenance = structuredClone(forgedSafari);
  delete invalidProvenance.resourceObservations.player;
  const missingBytes = Buffer.from(JSON.stringify(invalidProvenance));
  assert.throws(() => reviewAppleAudioAttestation(missingBytes, { ...attestation, reportSha256: createHash("sha256").update(missingBytes).digest("hex") }), /player/);
  const relabeled = structuredClone(report);
  relabeled.hostIdentity = { ...report.hostIdentity, observedHostPlatform: "macos-safari", browserName: "Safari", browserVersion: "27.2", osVersion: "27.2", webdriver: false, automationHints: [], browserIdentity: forgedSafari.hostIdentity.browserIdentity };
  const relabeledBytes = Buffer.from(JSON.stringify(relabeled));
  assert.throws(() => reviewAppleAudioAttestation(relabeledBytes, { ...attestation, reportSha256: createHash("sha256").update(relabeledBytes).digest("hex") }), /Safari active-page preflight/);
  assert.deepEqual(revalidated.unsupportedControl, report.unsupportedControl);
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
  assert.equal(report.collectionStatus, "complete");
  assert.match(await page.locator("#apple-audio-proof-status").textContent(), /Browser: (?:Chromium|Google Chrome) \d+(?:\.\d+)+; engine: Blink version unknown/u);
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
  assert.equal(report.assetDeliveryStatus, "controlled-loopback-fixture-snapshot");
  assert.match(report.assetDeliveryDescription, /marker is a delivery declaration, not authentication for arbitrary origins/u);
  assert.equal(report.executableIdentityStatus, "verified");
  assert.equal(report.hostIdentity.playerSha256, undefined);
  assert.equal(report.hostIdentity.workletSha256, undefined);
  assert.deepEqual(report.resourceObservations.player, {
    sha256: manifest.playerSha256, size: report.resourceObservations.player.size,
  });
  assert.deepEqual(report.resourceObservations.worklet, {
    sha256: manifest.workletSha256, size: report.resourceObservations.worklet.size,
  });
  assert.equal(report.playerSha256, manifest.playerSha256, "controlled executed reports bind the player hash at top level");
  assert.equal(report.workletSha256, manifest.workletSha256, "controlled executed reports bind the worklet hash at top level");
  console.log(`Chromium proof collector completed ${report.fixtures.length} formats, invalid control and export; Apple eligibility correctly failed closed (${report.hostIdentity.kind}).`);
  const partialPage = await context.newPage();
  const partialPageErrors = [];
  partialPage.on("pageerror", (error) => partialPageErrors.push(error.message));
  await partialPage.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "domcontentloaded" });
  await partialPage.locator("#apple-audio-proof-start").click();
  for (let index = 0; index < 10; index += 1) {
    await partialPage.keyboard.press("Enter");
    await partialPage.waitForTimeout(500);
  }
  await partialPage.keyboard.press("p");
  await partialPage.waitForFunction(() => {
    const snapshot = globalThis.__tkrLastGoodAudioSnapshot;
    return snapshot?.events?.some(({ kind }) => kind === "load")
      && snapshot.hostAudioLoopCaptures?.some((row) => row.complete && row.periodFrames > 0
        && row.capturedFrames === 4 * row.periodFrames && row.periodStatistics?.length === 4)
      && !snapshot.events.some((row) => row.direction === "out" && row.kind === "stop"
        && row.asset?.replaceAll("\\", "/").toLowerCase().endsWith("mobile-invalid-audio.ogg"));
  }, undefined, { timeout: 120_000 });
  await partialPage.evaluate(() => { globalThis.__tkrFailNextAudioPoll = true; });
  await partialPage.waitForFunction(() => globalThis.__tkrAppleAudioProofReport?.collectionStatus !== undefined,
    undefined, { timeout: 15_000 });
  const partialReport = await partialPage.evaluate(() => ({
    report: globalThis.__tkrAppleAudioProofReport,
    snapshot: globalThis.__tkrLastGoodAudioSnapshot,
  }));
  assert.equal(partialReport.report.collectionStatus, "incomplete");
  assert.equal(partialReport.report.resultStatus, "fail");
  assert.equal(partialReport.report.acceptanceStatus, "fail");
  assert.match(partialReport.report.failureReason, /worklet audio-events response timed out/u);
  assert.ok(partialReport.report.workletAudioEvents.some(({ kind }) => kind === "load"),
    "failed poll must retain events from the last successful snapshot");
  const completedFixture = partialReport.snapshot.hostAudioLoopCaptures.find((row) => row.complete
    && row.periodFrames > 0 && row.capturedFrames === 4 * row.periodFrames);
  assert.ok(completedFixture?.outputPeak > 0 && completedFixture.periodStatistics.length === 4,
    "interruption must follow four measured, non-silent periods of a fixture");
  assert.ok(partialReport.report.hostAudioDecodeInputs.length > 0,
    "failed poll must retain decoder input identities for completed fixture observations");
  assert.ok(partialReport.report.packagedAssetIntegrity.length > 0,
    "failed poll must retain verified packaged fixture identity rows");
  assert.equal(partialReport.report.workletAudioEvents.length, partialReport.snapshot.events.length);
  assert.deepEqual(partialReport.report.loopCaptures, partialReport.snapshot.hostAudioLoopCaptures);
  const partialStatus = await partialPage.locator("#apple-audio-proof-status").textContent();
  assert.match(partialStatus, /Collection incomplete; acceptance fail/u);
  assert.match(partialStatus, /Browser: (?:Chromium|Google Chrome) \d+(?:\.\d+)+; engine: Blink version unknown/u);
  const [partialDownload] = await Promise.all([
    partialPage.waitForEvent("download"),
    partialPage.locator("#apple-audio-proof-download").click(),
  ]);
  const partialPath = await partialDownload.path();
  assert.ok(partialPath);
  const partialExport = JSON.parse(readFileSync(partialPath, "utf8"));
  assert.equal(partialExport.collectionStatus, "incomplete");
  assert.equal(partialExport.failureReason, partialReport.report.failureReason);
  assert.equal(partialExport.workletAudioEvents.length, partialReport.snapshot.events.length);
  assert.deepEqual(partialExport.loopCaptures.find((row) => row.asset === completedFixture.asset
    && row.startFrame === completedFixture.startFrame), completedFixture);
  assert.deepEqual(partialExport.loopCaptures, partialReport.snapshot.hostAudioLoopCaptures);
  assert.deepEqual(partialPageErrors, []);
  console.log("Chromium failure regression preserved the last successful fixture/events/PCM snapshot and labeled the report incomplete.");
} finally {
  await browser?.close();
  await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
}
