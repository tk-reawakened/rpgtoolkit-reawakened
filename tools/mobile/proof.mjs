// Exercise the built Capacitor APK on an Android device or emulator and retain only readings
// observed from its live page. No browser or filesystem mocks are installed here.
//
//   pnpm mobile:proof
//
// The emulator must already be booted. The script installs and launches the debug
// APK, retries WebView attachment for at most three minutes, drives the demo
// through its title sequence, proves a canvas tap changes the player position,
// rotates the device, then relaunches and checks the page's host-blob-presence
// probe. The field records existence, not game-state restoration.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _android } from "@playwright/test";
import { decodeTexture } from "@tk-reawakened/core";
import { assertCanvasFrame, assertDocumentTitle, assertReport, assertScreenshotManifest } from "./proof-validation.mjs";
import { adbWithTimeout, installApk, runAdbWithTimeout } from "./proof-adb.mjs";
import { classifyProcess } from "./proof-process.mjs";
import { adbServerOptions, attachPage, closeDevice, selectDevice } from "./proof-android.mjs";
import { launchAndConnect as retryAttach } from "./proof-retry.mjs";
import { probeScreenshotStages } from "./proof-telemetry.mjs";
import { scheduleEmulatorCleanup } from "./proof-cleanup.mjs";
import { dispatchCanvasTap, prepareTapTarget, waitForPointerEvents } from "./proof-tap.mjs";
import { createPageTracker } from "./proof-lifecycle.mjs";
import { runWithClosedTargetRecovery } from "./proof-recovery.mjs";
import { classifyCausalCueCapture, installMobileWasmProvenance, runAndroidAudioCapture, summarizeWorkletPhase, verifyMobileApkPair } from "./native-audio-proof.mjs";
import { validateCompressedAudioFixtureManifest, validateCompressedAudioProof } from "./compressed-audio-proof.mjs";
import { COMPRESSED_AUDIO_START_KEY } from "./compressed-audio-proof-package.mjs";
import { derivePlayerBundle } from "./player-bundle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const { appId, appName } = JSON.parse(readFileSync(join(root, "packages", "runner-mobile", "capacitor.config.json"), "utf8"));
const activity = `${appId}/.MainActivity`;
const apk = process.env.MOBILE_PROOF_APK === undefined
  ? join(root, "packages", "runner-mobile", "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk")
  : resolve(root, process.env.MOBILE_PROOF_APK);
const captureApk = join(root, "tools", "mobile", "audio-capture-android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const output = resolve(process.env.MOBILE_PROOF_DIR ?? join(root, "artifacts", "mobile-proof"));
const proof = {
  schema: 1,
  platform: "Android (device details not yet available)",
  apk,
  deviceModel: null,
  webView: null,
  apkSha256: null,
  readings: {},
  screenshots: {},
  canvasFrames: {},
  saveProbeMeaning: "save.blobPresent means the host blob exists; the page does not restore game state",
  attachAttempts: [],
  nativeAudio: null,
  wasmProvenance: null,
  sf3Fixture: null,
  compressedAudio: null,
  browserLifecycleBeforeProvenanceCollection: null,
  browserLifecycleAfterProvenanceCollection: null,
};
const pageTracker = createPageTracker();
// Attach gets its own bounded deadline (see #1057): exponential backoff covers emulator/boot
// jitter and devtools ECONNRESET, while board-entry assertions below remain strict and unretried.
const ATTACH_TIMEOUT_MS = 180_000;
const ATTACH_BACKOFF_INITIAL_MS = 500;
const ATTACH_BACKOFF_MAX_MS = 8_000;
const ATTACH_LOGCAT_LINES = 20;
const ADB_COMMAND_TIMEOUT_MS = 15_000;
const PROTOCOL_TIMEOUT_MS = Number(process.env.PROTOCOL_TIMEOUT_MS ?? 60_000);

function protocolCall(description, operation, timeoutMs = PROTOCOL_TIMEOUT_MS) {
  let timer;
  const command = Promise.resolve().then(operation);
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms: ${description}`)), timeoutMs);
  });
  return Promise.race([command, timeout]).finally(() => clearTimeout(timer));
}

mkdirSync(output, { recursive: true });

function runAdb(...args) {
  return runAdbWithTimeout(ADB_COMMAND_TIMEOUT_MS, ...args);
}

function adb(...args) {
  return adbWithTimeout(ADB_COMMAND_TIMEOUT_MS, ...args);
}
function readWebViewIdentity(output) {
  const match = output.match(/Current WebView package(?: \(name,\s*version\))?:\s*\(?([A-Za-z0-9_.]+),?\s*([0-9][^\s)]*)\)?/i)
    ?? output.match(/Current WebView package is ([A-Za-z0-9_.]+),?\s*version\s+([0-9][^\s)]+)/i);
  if (match === null) throw new Error(`Android WebView provider/version is unavailable: ${output.slice(0, 2_000)}`);
  return { package: match[1], version: match[2], updateService: output.trim() };
}

function attachAdb(deadline, ...args) {
  const remaining = Math.max(1, Math.min(ADB_COMMAND_TIMEOUT_MS, deadline - Date.now()));
  return runAdbWithTimeout(remaining, ...args);
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

async function livePage(page, timeoutMs = PROTOCOL_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const hasReport = await protocolCall("checking for the mobile page report",
        () => page.evaluate(() => window.__mobile !== undefined),
        Math.min(PROTOCOL_TIMEOUT_MS, Math.max(1, deadline - Date.now())));
      if (hasReport) return page;
    } catch (error) {
      lastError = error;
    }
    await delay(Math.min(500, Math.max(0, deadline - Date.now())));
  }
  const detail = lastError === undefined ? "window.__mobile remained undefined" : `last error: ${String(lastError)}`;
  throw new Error(`The Android WebView did not publish window.__mobile before its deadline; ${detail}`, { cause: lastError });
}

async function report(page, timeoutMs = PROTOCOL_TIMEOUT_MS) {
  return protocolCall("reading the mobile page report", () => page.evaluate(() => {
    // The installed app cannot be given `?diagnostics`; the proof turns the mode on so the report carries its state hash
    // on every frame and the title mirrors it (docs/spec/engine/runners.md#diagnostics-mode).
    window.__tkrDiagnostics?.(true);
    return window.__mobile ?? null;
  }), timeoutMs);
}

async function waitFor(page, predicate, description, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  let sliceMs = 15_000;
  while (Date.now() < deadline) {
    const remaining = Math.max(5_000, Math.min(sliceMs, deadline - Date.now()));
    try {
      last = await report(page, remaining);
    } catch {
      sliceMs = Math.min(sliceMs * 1.5, PROTOCOL_TIMEOUT_MS);
      await delay(1_000);
      continue;
    }
    if (predicate(last)) return last;
    if (last?.error) throw new Error(`${description}: page error: ${last.error}`);
    await delay(500);
  }
  throw new Error(`${description} timed out; last page report: ${JSON.stringify(last)}`);
}

async function captureReading(page, label, options, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  let sliceMs = 15_000;
  while (Date.now() < deadline) {
    try {
      const remaining = Math.max(5_000, Math.min(sliceMs, deadline - Date.now()));
      const captured = await protocolCall(`capturing ${label} page reading`, () => page.evaluate(() => {
        window.__tkrDiagnostics?.(true);
        return { report: window.__mobile ?? null, documentTitle: document.title };
      }), remaining);
      const pageReport = assertReport(captured.report, label, options);
      assertDocumentTitle(pageReport, captured.documentTitle, label);
      return { report: pageReport, documentTitle: captured.documentTitle };
    } catch (err) {
      lastError = err;
      sliceMs = Math.min(sliceMs * 1.5, 60_000);
      await delay(1_000);
    }
  }
  throw lastError;
}
async function captureCanvasContent(page) {
  return protocolCall("reading rendered mobile canvas pixels", () => page.evaluate(() => {
    const canvas = document.querySelector("#screen");
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("the mobile screen canvas is absent");
    const gl = canvas.getContext("webgl2");
    if (gl === null) throw new Error("the mobile screen has no WebGL2 context");
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    if (width <= 0 || height <= 0) throw new Error(`the mobile drawing buffer is empty: ${width}x${height}`);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let nonBlackPixels = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] === 0 && pixels[index + 1] === 0 && pixels[index + 2] === 0) continue;
      nonBlackPixels += 1;
      const pixel = index / 4;
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    return {
      width,
      height,
      nonBlackPixels,
      nonBlackRatio: nonBlackPixels / (width * height),
      bounds: nonBlackPixels === 0 ? null : { minX, minY, maxX, maxY },
      // The presented frame as a PNG, taken in this same call. Playwright's page screenshot goes through the Android
      // WebView compositor and came out black while this reading passed (#1657); capturing the canvas here means the
      // retained game artefact is the frame the assertions measured.
      dataUrl: canvas.toDataURL("image/png"),
    };
  }));
}

function assertTitleRendering(reading, canvasContent) {
  const render = reading.report.render;
  if (render === null || typeof render !== "object" ||
    !Number.isSafeInteger(render.drawn) || render.drawn <= 0 ||
    !Number.isSafeInteger(render.deferred) || render.deferred !== 0 ||
    render.deferredByKind === null || typeof render.deferredByKind !== "object" ||
    Array.isArray(render.deferredByKind) ||
    Object.values(render.deferredByKind).some((count) => !Number.isSafeInteger(count) || count !== 0) ||
    !Array.isArray(render.diagnostics) || render.diagnostics.length !== 0) {
    throw new Error(`title frame did not render completely: ${JSON.stringify(render)}`);
  }
  const minimumContentPixels = Math.max(64, Math.ceil(canvasContent.width * canvasContent.height * 0.001));
  if (canvasContent.nonBlackPixels < minimumContentPixels) {
    throw new Error(`title canvas is black or lacks visible content: ${JSON.stringify({ canvasContent, minimumContentPixels })}`);
  }
}


/**
 * Save the frame a reading measured as `${name}-canvas.png` and decode it back, so a black artefact is impossible while
 * the reading passes. Returns the decoded size and non-black pixel count for the proof record.
 */
async function saveCanvasFrame(name, canvasContent) {
  const marker = canvasContent.dataUrl.indexOf(",");
  if (marker < 0) throw new Error(`${name}: the canvas produced no PNG data`);
  const bytes = new Uint8Array(Buffer.from(canvasContent.dataUrl.slice(marker + 1), "base64"));
  const path = join(output, `${name}-canvas.png`);
  writeFileSync(path, bytes);
  const decoded = decodeTexture(bytes, path);
  if (!decoded.ok) throw new Error(`${name}: the saved canvas frame does not decode: ${decoded.error.message}`);
  const stats = assertCanvasFrame(decoded.value, name);
  proof.canvasFrames = proof.canvasFrames ?? {};
  proof.canvasFrames[name] = { path, ...stats };
  return path;
}

async function screenshot(page, name, reconnect = null) {
  const path = join(output, `${name}.png`);
  proof.screenshotTelemetry = proof.screenshotTelemetry ?? {};
  const probe = await probeScreenshotStages(page, name, PROTOCOL_TIMEOUT_MS);
  proof.screenshotTelemetry[name] = probe;
  await delay(500);
  const captureStart = Date.now();
  const slices = [20_000, 30_000, PROTOCOL_TIMEOUT_MS];
  let lastError;
  for (let attempt = 0; attempt < slices.length; attempt += 1) {
    const sliceMs = slices[attempt];
    try {
      await protocolCall(`saving ${name} screenshot (attempt ${attempt + 1})`, () =>
        page.screenshot({ path, animations: "disabled", timeout: sliceMs }),
        sliceMs + 500);
      probe.capture = { durationMs: Date.now() - captureStart, status: "completed", attempts: attempt + 1 };
      proof.screenshots[name] = path;
      return page;
    } catch (err) {
      lastError = err;
      if (attempt + 1 < slices.length) {
        await delay(1_000 * (attempt + 1));
        if (reconnect !== null && (page.isClosed?.() === true || /closed/i.test(String(err?.message ?? err)))) {
          page = await reconnect();
        }
      }
    }
  }
  probe.capture = { durationMs: Date.now() - captureStart, error: lastError.message, attempts: slices.length };
  throw lastError;
}


function attachObservation(stage, attempt, startedAt, deadline) {
  const process = attachAdb(deadline, "shell", "pidof", appId);
  const { state: processState, pid } = classifyProcess(process);
  const logcat = attachAdb(deadline, "logcat", "-d", "-t", String(ATTACH_LOGCAT_LINES), "-v", "brief",
    "-s", "chromium:*", "ActivityManager:*", "AndroidRuntime:*");
  return {
    stage,
    attempt,
    elapsedMs: Date.now() - startedAt,
    processState,
    pid,
    pidof: { exitCode: process.status, output: retainedStdout(process.stdout), stderr: process.stderr },
    logcat: { exitCode: logcat.status, output: logcat.stdout, stderr: logcat.stderr },
  };
}

// Keep the raw pidof response diagnosable without dumping unbounded bytes into
// the artifact: strip control characters and cap the retained text (#1080).
function retainedStdout(text) {
  return text.replace(/[^\x20-\x7e\t\n]/g, "¦").slice(0, 400);
}


function launchAndConnect(stage, serial, serverOptions, timeoutMs = ATTACH_TIMEOUT_MS) {
  return retryAttach(stage, serial, timeoutMs, {
    now: Date.now,
    observe: attachObservation,
    start: (deadline) => attachAdb(deadline, "shell", "am", "start", "-n", activity),
    select: (target, remaining) => selectDevice(_android, target, remaining, serverOptions),
    attach: attachPage,
    live: livePage,
    close: closeDevice,
    delay,
    attempts: proof.attachAttempts,
    log: console.log,
    appId,
    protocolTimeoutMs: 90_000,
    initialBackoffMs: ATTACH_BACKOFF_INITIAL_MS,
    maxBackoffMs: ATTACH_BACKOFF_MAX_MS,
  });
}

async function releaseCompressedAudioSequence(page) {
  await protocolCall("releasing the compressed-audio proof sequence",
    () => page.keyboard.press(`Key${COMPRESSED_AUDIO_START_KEY}`), 10_000);
}

async function enterBoard(page, timeoutMs = 90_000) {
  await waitFor(page, (value) => value !== null && value.tick > 30, "waiting for the title sequence", timeoutMs);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const value = await report(page).catch(() => null);
    if (value?.board !== null && value?.board !== undefined) break;
    await protocolCall("sending title-entry key", () => page.keyboard.press("Enter"), 10_000).catch(() => {});
    await delay(500);
  }
  return waitFor(page, (value) => value?.board !== null && value?.board !== undefined, "entering the demo board", timeoutMs);
}

async function settledPlayer(page, initialReport = null, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let previous = initialReport ?? null;
  let stableTicks = 0;
  const targetStable = initialReport !== null ? 1 : 2;
  let sliceMs = 15_000;
  while (Date.now() < deadline) {
    const remaining = Math.max(5_000, Math.min(sliceMs, deadline - Date.now()));
    let reading = null;
    try {
      reading = await protocolCall("reading settled player report", () => page.evaluate(() => {
        window.__tkrDiagnostics?.(true);
        return { report: window.__mobile ?? null, documentTitle: document.title };
      }), remaining);
    } catch {
      sliceMs = Math.min(sliceMs * 1.5, PROTOCOL_TIMEOUT_MS);
      await delay(1_000);
      continue;
    }

    const current = reading?.report;
    if (current?.error) throw new Error(`waiting for a settled player: ${current.error}`);
    if (current?.board !== null && current?.board !== undefined && current?.player !== null && current?.player !== undefined) {
      if (previous !== null && current.tick > previous.tick) {
        if (current.player.x === previous.player.x && current.player.y === previous.player.y) stableTicks += 1;
        else stableTicks = 0;
        if (stableTicks >= targetStable) {
          const pageReport = assertReport(reading.report, "settled pre-tap baseline");
          assertDocumentTitle(pageReport, reading.documentTitle, "settled pre-tap baseline");
          return { report: pageReport, documentTitle: reading.documentTitle };
        }
      }
      previous = current;
    }
    await delay(500);
  }
  throw new Error(`player did not settle before tap; last report: ${JSON.stringify(previous)}`);
}

async function canvasTap(page, baseline) {
  const target = await prepareTapTarget(page, {
    timeoutMs: 90_000,
    initialSliceMs: 15_000,
    maxSliceMs: 45_000,
    sliceFactor: 1.5,
    initialBackoffMs: 500,
    maxBackoffMs: 4_000,
    delay,
    now: Date.now,
    protocolCall,
  });

  await dispatchCanvasTap(page, target, {
    timeoutMs: 60_000,
    initialSliceMs: 15_000,
    maxSliceMs: 30_000,
    sliceFactor: 1.5,
    initialBackoffMs: 1_000,
    maxBackoffMs: 4_000,
    delay,
    now: Date.now,
    protocolCall,
  });

  const pointerEvents = await waitForPointerEvents(page, {
    target,
    timeoutMs: 45_000,
    initialSliceMs: 10_000,
    maxSliceMs: 30_000,
    sliceFactor: 1.5,
    pollIntervalMs: 500,
    delay,
    now: Date.now,
    protocolCall,
  });

  const beforePlayer = baseline.report.player;
  const changed = await waitFor(page,
    (value) => value?.player !== null && value?.player !== undefined &&
      (value.player.x !== beforePlayer.x || value.player.y !== beforePlayer.y),
    `waiting for player position to change after canvas tap at ${target.logical.x},${target.logical.y}`,
    90_000);
  const reading = await captureReading(page, "canvas tap");
  return {
    reading,
    target,
    pointerEvents,
    playerBefore: beforePlayer,
    playerAfter: changed.player,
  };
}

function captureFailureEvidence(error) {
  const logcat = runAdbWithTimeout(5_000, "logcat", "-d", "-v", "threadtime",
    "-s", "chromium:*", "ActivityManager:*", "AndroidRuntime:*");
  const activities = runAdbWithTimeout(5_000, "shell", "dumpsys", "activity", "activities");
  const bootLog = runAdbWithTimeout(5_000, "logcat", "-d", "-b", "all", "-v", "threadtime");
  const apkExists = existsSync(apk);
  const evidence = {
    error: error instanceof Error ? error.stack ?? error.message : String(error),
    apk: { path: apk, exists: apkExists, sizeBytes: apkExists ? statSync(apk).size : null },
    screenshotTelemetry: proof.screenshotTelemetry ?? null,
    browserLifecycle: proof.browserLifecycleAtTeardown ?? null,
    // Scoped to the Wasm-provenance setup guard: only that catch samples the still-open target. For every other failure this is
    // explicitly unavailable rather than inferred from a snapshot taken after teardown.
    webViewTargetClosure: proof.webViewTargetClosureOnProvenanceFailure ?? {
      status: "unavailable",
      reason: "the failure was not in the Wasm-provenance setup guard",
    },
    provenanceTargetRecovery: proof.provenanceTargetRecovery ?? null,
    browserLifecycleSnapshots: {
      beforeProvenanceCollection: proof.browserLifecycleBeforeProvenanceCollection,
      afterProvenanceCollection: proof.browserLifecycleAfterProvenanceCollection,
    },
    androidLogcat: {
      command: "adb logcat -d -v threadtime -s chromium:* ActivityManager:* AndroidRuntime:*",
      exitCode: logcat.status,
      output: logcat.stdout,
      stderr: logcat.stderr,
    },
    activities: {
      command: "adb shell dumpsys activity activities | grep -i tkreawakened",
      exitCode: activities.status,
      matchingLines: activities.stdout.split(/\r?\n/).filter((line) => /tkreawakened/i.test(line)),
      stderr: activities.stderr,
    },
    emulatorBootLogTail: {
      command: "adb logcat -d -b all -v threadtime (last 250 lines)",
      exitCode: bootLog.status,
      output: bootLog.stdout.split(/\r?\n/).slice(-250).join("\n"),
      stderr: bootLog.stderr,
    },
    audioDriver: {
      command: "adb logcat -d -b all -v threadtime (audio driver / capture lines)",
      matchingLines: bootLog.stdout.split(/\r?\n/)
        .filter((line) => /audio|AudioFlinger|AudioRecord|pcmWrite|audiocapture/i.test(line))
        .slice(-120),
    },
  };
  const path = join(output, "failure-evidence.json");
  writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`);
  return path;
}
async function main() {
  const serverOptions = adbServerOptions(process.env);
  adb("wait-for-device");
  const serial = adb("get-serialno");
  if (!serial || serial === "unknown") throw new Error(`adb did not identify a usable Android device: ${serial}`);
  process.env.ANDROID_SERIAL = serial;
  proof.deviceSerial = serial;
  proof.platform = `Android ${adb("shell", "getprop", "ro.build.version.release")} API ${adb("shell", "getprop", "ro.build.version.sdk")} ${adb("shell", "getprop", "ro.product.cpu.abi")}`;
  proof.deviceModel = adb("shell", "getprop", "ro.product.model");
  proof.webView = readWebViewIdentity(adb("shell", "dumpsys", "webviewupdate"));
  const fixtureManifestPath = process.env.MOBILE_AUDIO_FIXTURE_MANIFEST;
  if (fixtureManifestPath === undefined && process.env.CI === "true") {
    throw new Error("CI mobile proof requires MOBILE_AUDIO_FIXTURE_MANIFEST from the APK build");
  }
  if (fixtureManifestPath !== undefined) {
    const resolvedFixtureManifest = resolve(root, fixtureManifestPath);
    if (!existsSync(resolvedFixtureManifest)) throw new Error(`SF3 fixture metadata is missing: ${resolvedFixtureManifest}`);
    const metadata = JSON.parse(readFileSync(resolvedFixtureManifest, "utf8"));
    if (metadata.schema !== 1 || metadata.package?.file !== "demo.tpk"
      || metadata.soundFont?.file !== "Media/test-minimal.sf3"
      || !/^[a-f0-9]{64}$/.test(metadata.package?.sha256 ?? "")
      || !/^[a-f0-9]{64}$/.test(metadata.soundFont?.sha256 ?? "")
      || !/^[a-f0-9]{64}$/.test(metadata.midi?.sha256 ?? "")) {
      throw new Error(`invalid SF3 mobile fixture metadata: ${JSON.stringify(metadata)}`);
    }
    validateCompressedAudioFixtureManifest(metadata.compressedAudio);
    proof.sf3Fixture = metadata;
  }
  installApk(apk);
  proof.apkSha256 = createHash("sha256").update(readFileSync(apk)).digest("hex");
  if (process.env.CI === "true") {
    const cleared = adb("shell", "pm", "clear", appId);
    if (cleared !== "Success") throw new Error(`could not clear Android app data for a fresh CI proof: ${cleared}`);
  }
  try {
    adb("shell", "settings", "put", "global", "cached_apps_freezer", "disabled");
    adb("shell", "device_config", "put", "activity_manager_native_boot", "use_freezer", "false");
    adb("shell", "svc", "power", "stayon", "true");
    adb("shell", "wm", "dismiss-keyguard");
    for (const pkg of [
      "com.google.android.googlequicksearchbox",
      "com.google.android.apps.photos",
      "com.google.android.apps.messaging",
      "com.google.android.settings.intelligence",
      "com.google.android.federatedcompute",
      "com.google.android.healthconnect.controller",
      "com.google.android.nfc",
      "com.google.android.ondevicepersonalization.services",
      "com.google.android.projection.gearhead",
      "com.google.android.rkpdapp",
      "com.google.android.adservices.api",
      "com.google.android.ext.services",
      "com.android.vending",
    ]) {
      try { runAdb("shell", "pm", "disable-user", "--user", "0", pkg); } catch {}
      try { runAdb("shell", "am", "force-stop", pkg); } catch {}
    }
  } catch {}
  const initial = await launchAndConnect("initial launch", serial, serverOptions);
  let device = initial.device;
  let page = initial.page;
  try {
    const titleCandidate = await waitFor(page,
      (value) => value !== null && value.tick > 30 && value.render !== undefined,
      "waiting for the live rendered title report");
    if (titleCandidate.board !== null) throw new Error(`title checkpoint unexpectedly already has a board: ${JSON.stringify(titleCandidate)}`);
    const titleReading = await captureReading(page, "title", { needsBoard: false, needsSave: false });
    const titleCanvas = await captureCanvasContent(page);
    assertTitleRendering(titleReading, titleCanvas);
    titleReading.canvas = titleCanvas;
    if (titleReading.report.save?.blobPresent !== false) {
      throw new Error(`first launch found an existing host blob; the proof requires clean app data: ${JSON.stringify(titleReading.report.save)}`);
    }
    if (titleReading.report.save.written !== true) {
      throw new Error(`first launch did not confirm a host blob write: ${JSON.stringify(titleReading.report.save)}`);
    }
    if (titleReading.report.board !== null) throw new Error(`title screenshot is not on the title screen: ${JSON.stringify(titleReading.report)}`);
    proof.readings.title = titleReading;
    await saveCanvasFrame("title", titleCanvas);
    await delay(500);
    page = await screenshot(page, "title", async () => {
      pageTracker.dispose();
      await closeDevice(device, PROTOCOL_TIMEOUT_MS).catch(() => {});
      device = undefined;
      const reconnected = await launchAndConnect("title screenshot reconnect", serial, serverOptions);
      device = reconnected.device;
      page = reconnected.page;
      return page;
    });
    const trackPage = (nextPage, nextDevice) => pageTracker.set(nextPage, nextDevice);
    trackPage(page, device);
    const captureApkPath = process.env.MOBILE_AUDIO_CAPTURE_APK === undefined
      ? (process.env.CI === "true" ? captureApk : null)
      : resolve(root, process.env.MOBILE_AUDIO_CAPTURE_APK);
    if (captureApkPath === null) {
      if (process.env.CI === "true") throw new Error("CI mobile proof requires MOBILE_AUDIO_CAPTURE_APK for native output capture");
      proof.nativeAudio = { status: "not-run", reason: "MOBILE_AUDIO_CAPTURE_APK was not provided" };
      // Without the causal SF3 capture nothing needs the gate held; release it so the board's script ends.
      await enterBoard(page);
      await releaseCompressedAudioSequence(page);
    } else {
      if (proof.sf3Fixture === null) throw new Error("native SF3 playback proof requires generated fixture metadata");
      const parityApk = process.env.MOBILE_APK_PARITY;
      if (!parityApk) throw new Error("native SF3 playback proof requires MOBILE_APK_PARITY pointing to the uninstrumented APK");
      const apkPair = verifyMobileApkPair(apk, resolve(root, parityApk), proof.sf3Fixture, {
        baseline: await derivePlayerBundle(root, { instrumented: false }),
        instrumented: await derivePlayerBundle(root, { instrumented: true }),
      });
      proof.buildParity = apkPair;
      let wasmProof;
      proof.provenanceTargetRecovery = [];
      try {
        // One bounded recovery for a WebView target that closed while its app process kept running (#4809): adb was offline
        // at the same time, which suggests (but does not prove) a dropped host adb transport. Reattach to the same pid and
        // redo the setup, which reloads the page anyway. A crash, a different or absent process, or a second failure
        // rethrows the original error.
        ({ value: wasmProof } = await runWithClosedTargetRecovery({
          attempts: proof.provenanceTargetRecovery,
          attempt: () => installMobileWasmProvenance(page, {
            apkPair,
            apkSha256: proof.apkSha256,
            expectedBankSha256: proof.sf3Fixture.soundFont.sha256,
            expectedMidiSha256: proof.sf3Fixture.midi.sha256,
            expectedMidiAsset: proof.sf3Fixture.midi.file,
          }),
          snapshot: () => pageTracker.snapshot(),
          sampleProcess: () => runAdbWithTimeout(5_000, "shell", "pidof", appId),
          waitForDevice: (timeoutMs) => runAdbWithTimeout(timeoutMs, "wait-for-device"),
          expectedPid: proof.attachAttempts.findLast((observation) => observation.connected === true)?.pid ?? null,
          sampledAt: "Wasm-provenance setup catch, before device teardown",
          delay,
          log: console.log,
          reconnect: async () => {
            pageTracker.dispose();
            await closeDevice(device, PROTOCOL_TIMEOUT_MS).catch(() => {});
            device = undefined;
            const reconnected = await launchAndConnect("Wasm-provenance target recovery", serial, serverOptions);
            device = reconnected.device;
            page = reconnected.page;
            trackPage(page, device);
            return { pid: reconnected.pid };
          },
        }));
      } catch (error) {
        const last = proof.provenanceTargetRecovery.at(-1);
        if (last !== undefined) proof.webViewTargetClosureOnProvenanceFailure = last.closure;
        throw error;
      }
      try {
        proof.nativeAudio = await runAndroidAudioCapture({
          adb,
          runAdb,
          page,
          playerAppId: appId,
          playerAppLabel: appName,
          captureApk: captureApkPath,
          enterBoard,
          evidenceFile: join(output, "media-projection-consent-hierarchy.xml"),
        });
        proof.browserLifecycleBeforeProvenanceCollection = pageTracker.snapshot();
        try {
          if (!proof.platform.includes("API 36")) {
            throw new Error(`compressed-audio proof requires Android API 36, observed ${proof.platform}`);
          }
          // runAndroidAudioCapture has already snapshotted the SF3 causal trace; only now may the compressed sequence
          // stop the board music and play on the same track.
          await releaseCompressedAudioSequence(page);
          await page.waitForFunction(() => document.querySelector("#live-status")?.textContent.includes("format.unsupported") === true,
            null, { timeout: 90_000 });
          const invalidAudioWarning = await page.evaluate(() => document.querySelector("#live-status")?.textContent ?? "");
          proof.wasmProvenance = await wasmProof.collect(proof.nativeAudio.cuePlayAcknowledgement.nodeIdentity);
          proof.compressedAudio = validateCompressedAudioProof({
            compressedAudio: proof.sf3Fixture.compressedAudio,
            packageSha256: proof.sf3Fixture.package.sha256,
            apkSha256: proof.apkSha256,
            packagedAssetIntegrity: apkPair.fixtureIdentity.compressedAudioAssets,
            platform: proof.platform,
            deviceModel: proof.deviceModel,
            webView: proof.webView,
            records: proof.wasmProvenance.records,
            hostAudioDecodeInputs: proof.wasmProvenance.hostAudioDecodeInputs,
            loopCaptures: proof.wasmProvenance.workletAudioLoopCaptures,
            invalidAudioSilenceCaptures: proof.wasmProvenance.workletAudioSilenceCaptures,
            invalidAudioWarning,
          });
        } catch (error) {
          proof.browserLifecycleAfterProvenanceCollection = pageTracker.snapshot();
          throw error;
        }
        proof.browserLifecycleAfterProvenanceCollection = pageTracker.snapshot();
        if (proof.wasmProvenance.session.timeOrigin !== proof.nativeAudio.sameSession.after.timeOrigin
          || proof.wasmProvenance.session.board !== proof.nativeAudio.sameSession.after.board) {
          throw new Error(`decoder provenance and native output capture came from different WebView sessions: ${JSON.stringify({
            provenance: proof.wasmProvenance.session,
            capture: proof.nativeAudio.sameSession.after,
          })}`);
        }
        const cueAcknowledgement = proof.nativeAudio.cuePlayAcknowledgement;
        const observedCue = proof.wasmProvenance.cuePlayback;
        const cue = { ...observedCue, processorId: cueAcknowledgement.processorId, contextId: cueAcknowledgement.contextId };
        if (cue.nodeIdentity !== cueAcknowledgement.nodeIdentity || cue.voice !== cueAcknowledgement.voice
          || cue.playOrder !== cueAcknowledgement.requestOrder || cue.playAcknowledgementOrder <= cue.playOrder) {
          throw new Error(`worklet and page traces do not identify the same fixture cue play: ${JSON.stringify({ cue, cueAcknowledgement })}`);
        }
        const phases = proof.nativeAudio.phases;
        for (const phase of phases) {
          const captured = proof.wasmProvenance.workletOutputCaptureWindows?.[String(phase.capture.windowGeneration)];
          phase.worklet = summarizeWorkletPhase(captured?.audioQuanta, cue.nodeIdentity,
            phase.capture.windowGeneration, captured?.overwriteCount);
        }
        const verdict = classifyCausalCueCapture({
          cue,
          phases,
          outputTrace: proof.nativeAudio.outputTrace,
          outputTraceOverflow: proof.nativeAudio.outputTraceOverflow,
          contextEvents: proof.nativeAudio.contextEvents,
          contextEventOverflow: proof.nativeAudio.contextEventOverflow,
          workletOverflow: false,
          workletDiagnosticRingOverwrites: proof.wasmProvenance.workletOutputQuantumOverwrites,
        });
        proof.nativeAudio.causalCaptureVerdict = verdict;
        if (!verdict.ok) throw new Error(`causal native SF3 capture did not prove selected-route output: ${JSON.stringify(verdict)}`);

      } finally {
        await wasmProof.dispose();
      }
    }

    const reconnectBoardPage = async (stage) => {
      pageTracker.dispose();
      await closeDevice(device, PROTOCOL_TIMEOUT_MS).catch(() => {});
      device = undefined;
      const reconnected = await launchAndConnect(stage, serial, serverOptions);
      device = reconnected.device;
      page = reconnected.page;
      trackPage(page, device);
      await enterBoard(page);
      await delay(1_000);
      return page;
    };

    await enterBoard(page);
    await delay(1_000);
    const board = await captureReading(page, "board entry");
    proof.readings.board = board;
    await delay(1_000);

    const tapBaseline = await settledPlayer(page, board.report);
    await delay(1_000);
    const tapped = await canvasTap(page, tapBaseline);
    const playerBefore = tapBaseline.report.player;
    const playerAfter = tapped.reading.report.player;
    if (playerAfter.x === playerBefore.x && playerAfter.y === playerBefore.y) {
      throw new Error(`player position did not change after trusted canvas touch at ${JSON.stringify(tapped.target.logical)}`);
    }
    proof.readings.tap = {
      ...tapped.reading,
      interaction: {
        target: tapped.target,
        pointerEvents: tapped.pointerEvents,
        playerBefore,
        playerAfter,
      },
    };
    await saveCanvasFrame("tap", await captureCanvasContent(page));
    await delay(500);
    page = await screenshot(page, "tap", async () => {
      const reconnectedPage = await reconnectBoardPage("tap screenshot reconnect");
      tapped.reading = await captureReading(reconnectedPage, "tap after reconnect");
      return reconnectedPage;
    });
    await delay(1_000);

    const beforeRotation = await protocolCall("reading viewport before rotation", () => page.evaluate(() => ({
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      timeOrigin: performance.timeOrigin,
    })));
    adb("shell", "settings", "put", "system", "accelerometer_rotation", "0");
    const requestedRotation = beforeRotation.viewport.width > beforeRotation.viewport.height ? "0" : "1";
    adb("shell", "settings", "put", "system", "user_rotation", requestedRotation);
    const rotationDeadline = Date.now() + 60_000;
    let afterRotation = beforeRotation;
    while (Date.now() < rotationDeadline) {
      await delay(500);
      afterRotation = await protocolCall("reading viewport after rotation", () => page.evaluate(() => ({
        viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
        timeOrigin: performance.timeOrigin,
      }))).catch(() => beforeRotation);
      if (afterRotation.viewport.width !== beforeRotation.viewport.width ||
        afterRotation.viewport.height !== beforeRotation.viewport.height) break;
    }
    if (afterRotation.viewport.width === beforeRotation.viewport.width &&
      afterRotation.viewport.height === beforeRotation.viewport.height) {
      throw new Error(`emulator rotation did not change WebView viewport: ${JSON.stringify({ beforeRotation, afterRotation })}`);
    }
    await waitFor(page,
      (value) => value?.board !== null && value?.board !== undefined && value.tick > tapped.reading.report.tick,
      "waiting for a later same-session report after rotation");
    const rotated = await captureReading(page, "rotation");
    if (rotated.report.tick <= tapped.reading.report.tick) {
      throw new Error(`same-session tick did not advance over rotation: ${tapped.reading.report.tick} -> ${rotated.report.tick}`);
    }
    if (afterRotation.timeOrigin !== beforeRotation.timeOrigin) {
      throw new Error(`rotation replaced the live document instead of preserving its session: ${beforeRotation.timeOrigin} -> ${afterRotation.timeOrigin}`);
    }
    proof.readings.rotation = { ...rotated, viewportBefore: beforeRotation, viewportAfter: afterRotation };
    await delay(500);
    await saveCanvasFrame("rotation", await captureCanvasContent(page));
    page = await screenshot(page, "rotation", () => reconnectBoardPage("rotation screenshot reconnect"));
    await delay(1_000);

    const beforeStop = await captureReading(page, "before force-stop");
    if (beforeStop.report.save?.written !== true) {
      throw new Error(`host blob write was not confirmed before force-stop: ${JSON.stringify(beforeStop.report.save)}`);
    }
    proof.readings.beforeForceStop = beforeStop;

    pageTracker.dispose();
    await closeDevice(device, PROTOCOL_TIMEOUT_MS);
    device = undefined;
    adb("shell", "am", "force-stop", appId);
    await delay(1_000);
    const relaunched = await launchAndConnect("force-stop relaunch", serial, serverOptions);
    device = relaunched.device;
    page = relaunched.page;
    trackPage(page, device);
    await enterBoard(page);
    await delay(1_000);
    const relaunch = await captureReading(page, "relaunch");
    if (relaunch.report.save?.blobPresent !== true) {
      throw new Error(`relaunch did not observe the previously written host blob: ${JSON.stringify(relaunch.report.save)}`);
    }
    await delay(500);
    await saveCanvasFrame("relaunch", await captureCanvasContent(page));
    page = await screenshot(page, "relaunch", () => reconnectBoardPage("relaunch screenshot reconnect"));
    proof.readings.relaunch = relaunch;
  } finally {
    // Snapshot before the intentional teardown; closing the Android device closes its pages/contexts (P1 review).
    proof.browserLifecycleAtTeardown = pageTracker.snapshot();
    pageTracker.dispose();
    if (device !== undefined) await closeDevice(device, PROTOCOL_TIMEOUT_MS).catch(() => {});
  }
}

try {
  await main();
  assertScreenshotManifest(proof.screenshots, existsSync, proof.canvasFrames ?? null);
  proof.result = "passed";
} catch (error) {
  proof.result = "failed";
  try {
    proof.failureEvidence = captureFailureEvidence(error);
  } catch (evidenceError) {
    proof.failureEvidenceError = String(evidenceError);
  }
  proof.error = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
} finally {
  const path = join(output, "readings.json");
  writeFileSync(path, `${JSON.stringify(proof, null, 2)}\n`);
  console.log(`Mobile emulator proof ${proof.result}; readings: ${path}`);
  // A compact, raw-PCM-free verdict in the job log, so the exact-head result is reviewable without the artifact.
  try {
    console.log(`Mobile emulator proof summary: ${JSON.stringify({
    result: proof.result,
    apkSha256: proof.apkSha256,
    platform: proof.platform,
    webView: proof.webView?.package === undefined ? null : { package: proof.webView.package, version: proof.webView.version },
    sf3CausalCapture: proof.nativeAudio?.causalCaptureVerdict?.ok ?? null,
    playerParity: proof.buildParity?.playerDerivedFromSources ?? null,
    compressedAudio: proof.compressedAudio === null ? null : {
      status: proof.compressedAudio.status,
      fixtures: proof.compressedAudio.fixtures.map(({ format, observedOutputFrames, maximumRepeatError, maximumSelectedPcmError }) => ({
        format, observedOutputFrames, maximumRepeatError, maximumSelectedPcmError })),
      unsupportedControl: {
        code: proof.compressedAudio.unsupportedControl.code,
        observedSilenceFrames: proof.compressedAudio.unsupportedControl.observedSilenceFrames,
        observedSilencePeak: proof.compressedAudio.unsupportedControl.observedSilencePeak,
      },
    },
    })}`);
  } catch (summaryError) {
    console.error(`could not summarize the mobile proof: ${String(summaryError)}`);
  }
  if (proof.error) console.error(proof.error);
  scheduleEmulatorCleanup();
  if (process.exitCode !== undefined) {
    const exitCode = process.exitCode;
    const forceExit = setTimeout(() => process.exit(exitCode), 3_000);
    forceExit.unref();
  }
}
