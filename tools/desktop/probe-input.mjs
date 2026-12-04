// Prove one real key press reaches the live engine inside the Electron window (entry 9.16).
//
//   node tools/desktop/probe-input.mjs --host-metrics
//   node tools/desktop/probe-input.mjs --authored-board
//   node tools/desktop/probe-input.mjs --game /path/to/game.tpk
//
// It launches the built desktop player exactly as `desktop:run` does, but with Chromium's remote debugging port open,
// then drives real input through the DevTools protocol (`Input.dispatchKeyEvent`, which delivers trusted key events to
// the focused page — the same path a physical keyboard takes inside the renderer). It reads the live status the page
// publishes on `window.__live` before and after, and reports the positions.
//
// This is the desktop counterpart to the browser movement test: that one proves the page's input path, this one proves
// the same path inside the packaged Electron window.

import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { judgeMovement } from "./probe-judge.mjs";
import { electronBinary } from "./electron-binary.mjs";
import { probeDesktopCsp } from "./probe-csp.mjs";
import { bindSf3ProofDocument, installSf3ProofInstrumentation, probeSf3Production } from "./sf3-production.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { browserDebuggingPort, parseDebuggerPort, waitForDebuggerPort } from "./debugger-ports.mjs";
import { stopChild } from "./child-process.mjs";
import { connect } from "./cdp-client.mjs";
import { gpuFallbackArgs, InfrastructureError, launchWithRecovery } from "./gpu-retry.mjs";
import { BinaryReader, deriveGameId, derivePackageIdentity, loadPackage, readDistributionManifest, readMainFile, writeDistributionPackage, writeMainFile } from "@tk-reawakened/core";
import {
  desktopStartupFailure,
  hasAdvancingLiveStatus,
  hasReadyDesktopStatus,
  isOwnedDesktopBootstrapDocument,
  observedDesktopTarget,
  safeDesktopUrl,
  selectExpectedDesktopTarget,
  selectDesktopBootstrapTarget,
  waitForExpectedPageUrl,
} from "./startup-diagnostics.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const dist = join(root, "packages", "runner-desktop", "dist");

function argument(name, fallback) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? resolve(process.argv[at + 1] ?? "") : fallback;
}
function rawArgument(name) {
  let found = null;
  for (let index = 0; index < process.argv.length; index += 1) {
    if (process.argv[index] === name) found = process.argv[index + 1] ?? "";
  }
  return found;
}


async function cleanupProbe(child, mainDebugger, page, userDataDirectory) {
  mainDebugger?.close();
  page?.close();
  // Bounded: SIGTERM, a grace period, SIGKILL, then a bounded wait (#2169). The old `await stopped` had no bound.
  if (child !== null) await stopChild(child);
  removeTemporaryDirectory(userDataDirectory);
  if (temporaryPackageDirectory !== null) {
    removeTemporaryDirectory(temporaryPackageDirectory);
    temporaryPackageDirectory = null;
  }
}

let temporaryPackageDirectory = null;

function hostMetricsPackagePath() {
  const source = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: new Uint8Array(readFileSync(join(root, "fixtures", "packages", "demo.tpk"))) });
  if (!source.ok) throw new Error(source.error.message);
  const manifest = readDistributionManifest(source.value);
  if (!manifest.ok) throw new Error(manifest.error.message);
  const mainPath = manifest.value.main;
  const files = source.value.files.filter((file) => file.path !== "manifest.json").map((file) => ({ path: file.path, bytes: file.bytes }));
  const mainFile = files.find((file) => file.path === mainPath);
  if (mainFile === undefined) throw new Error(`the demo package has no ${mainPath}`);
  const parsed = readMainFile(new BinaryReader(mainFile.bytes, mainPath));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const startupPath = "host-metrics.prg";
  const startup = `on(game, "viewportResized", (event) => {
  leftMargin = marginWidth("left")
  if (leftMargin > 0 && leftMargin == event.detail.marginLeft) {
    send("start.brd", leftMargin, 128, 1)
  }
})
`;
  const rewritten = writeMainFile({ ...parsed.value, startupPrg: startupPath });
  if (!rewritten.ok) throw new Error(rewritten.error.message);
  const tree = files.map((file) => (file.path === mainPath ? { path: file.path, bytes: rewritten.value } : file));
  tree.push({ path: `Prg/${startupPath}`, bytes: new TextEncoder().encode(startup) });
  const bytes = writeDistributionPackage({ files: tree, manifest: { schema: manifest.value.schema, main: mainPath, index: tree.map((file) => file.path) } });
  if (!bytes.ok) throw new Error(bytes.error.message);
  temporaryPackageDirectory = mkdtempSync(join(root, "fixtures", "packages", "host-metrics-"));
  process.once("exit", () => {
    if (temporaryPackageDirectory !== null) rmSync(temporaryPackageDirectory, { recursive: true, force: true });
  });
  const packageFile = join(temporaryPackageDirectory, "host-metrics.tpk");
  writeFileSync(packageFile, bytes.value);
  writeFileSync(`${packageFile}.json`, JSON.stringify({
    schema: 1,
    file: "host-metrics.tpk",
    sha256: createHash("sha256").update(bytes.value).digest("hex"),
    size: bytes.value.length,
    gameId: deriveGameId(rewritten.value, derivePackageIdentity(tree)),
    title: "Host metrics",
    version: "1",
  }));
  return packageFile;
}

function copyDirectoryContents(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const sourcePath = join(source, entry.name);
    const destinationPath = join(destination, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryContents(sourcePath, destinationPath);
    } else if (entry.isFile()) {
      writeFileSync(destinationPath, readFileSync(sourcePath));
    } else {
      throw new Error(`authored package source contains an unsupported entry: ${sourcePath}`);
    }
  }
}

function authoredGrassTerrainColors() {
  const tileSet = readFileSync(join(root, "docs", "spec", "examples", "game", "Game", "Example", "Tiles", "village.tst"));
  const headerBytes = 6;
  if (tileSet.readUInt16LE(0) !== 20 || tileSet.readUInt16LE(2) < 1 || tileSet.readUInt16LE(4) !== 1) {
    throw new Error("the authored village grass tile no longer uses a detail-1 .tst tileset");
  }
  // The board shades layer-1 cell (0,0) by (-60,-60,-40) via its layer-2 shade record.
  // Its layer-1 gradient adds (80,70,0) there, so the net tint is (20,10,-40).
  // Cell center (16,16) lies before gradient node (320,64) and receives its first endpoint.
  // See docs/spec/examples/listings/board.brd.txt and docs/spec/formats/tiles.md#shading.
  const colors = new Map();
  for (let x = 4; x < 28; x += 1) {
    for (let y = 4; y < 28; y += 1) {
      const offset = headerBytes + x * 32 * 3 + y * 3;
      const sourceColor = [tileSet[offset], tileSet[offset + 1], tileSet[offset + 2]];
      if (sourceColor.join(",") === "0,1,2") continue;
      const color = [
        Math.max(0, Math.min(255, sourceColor[0] + 20)),
        Math.max(0, Math.min(255, sourceColor[1] + 10)),
        Math.max(0, Math.min(255, sourceColor[2] - 40)),
      ];
      const key = color.join(",");
      colors.set(key, color);
    }
  }
  if (colors.size < 8) throw new Error("the authored village grass tile no longer contains its expected varied terrain pixels");
  return [...colors.values()].slice(0, 8);
}

function authoredBoardPackagePath() {
  temporaryPackageDirectory = mkdtempSync(join(tmpdir(), "tkr-authored-board-"));
  process.once("exit", () => {
    if (temporaryPackageDirectory !== null) rmSync(temporaryPackageDirectory, { recursive: true, force: true });
  });
  const sourceRoot = join(root, "docs", "spec", "examples", "game");
  const projectRoot = join(temporaryPackageDirectory, "project");
  const packageFile = join(temporaryPackageDirectory, "authored-example.tpk");
  // Distribution packages place Main/ and project asset directories at their root.
  // Stage the example's authored project files from Game/Example at that root.
  copyDirectoryContents(join(sourceRoot, "Game", "Example"), projectRoot);
  mkdirSync(join(projectRoot, "Main"), { recursive: true });
  writeFileSync(join(projectRoot, "Main", "example.gam"), readFileSync(join(sourceRoot, "Main", "example.gam")));
  execFileSync(
    process.execPath,
    [
      join(root, "tools", "make-package", "run.mjs"),
      projectRoot,
      "--out", packageFile,
      "--title", "Authored example village",
      "--version", "1",
    ],
    { cwd: root, stdio: "inherit" },
  );
  return packageFile;
}


function packagePath() {
  if (process.argv.includes("--host-metrics")) return hostMetricsPackagePath();
  if (process.argv.includes("--authored-board")) return authoredBoardPackagePath();
  const named = argument("--game", null);
  if (named !== null) return named;
  const out = join(root, "fixtures", "packages", "demo.tpk");
  execFileSync(
    process.execPath,
    [join(root, "tools", "make-package", "run.mjs"), join(root, "fixtures", "legacy", "demo"),
      "--closing-plan", join(root, "golden", "closing", "plan.json"), "--game", "demo", "--out", out, "--title", "Demo"],
    { cwd: root, stdio: "inherit" },
  );
  return out;
}
function sha256PackageFile(file) {
  try {
    if (!statSync(file).isFile()) throw new Error();
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    throw new Error("the requested --game package is unavailable or is not a readable regular file");
  }
}

function desktopPlayerUrl(traceEnabled, expectedPackageSha256) {
  const url = new URL("app://player/packages/runner-desktop/app/player.html");
  if (traceEnabled) {
    url.searchParams.set("__tkrStartupTrace", "1");
    url.searchParams.set("__tkrExpectedPackageSha256", expectedPackageSha256);
  }
  return url.toString();
}
function sf3ExpectedAudio(bankKind) {
  const bankPath = bankKind === "sf3"
    ? join(root, "packages", "synth", "test", "fixtures", "test-minimal.sf3")
    : bankKind === "sf2" ? join(root, "media", "soundfonts", "TK-16.sf2") : null;
  if (bankPath === null) throw new Error(`unknown desktop SF3 proof bank: ${bankKind}`);
  const bankBytes = readFileSync(bankPath);
  const midiBytes = readFileSync(join(root, "packages", "core", "test", "fixtures", "audio", "files", "midi0-480-default-tempo.mid"));
  const proofWorkletUrl = process.env.TKR_DESKTOP_SF3_PROOF_WORKLET_URL;
  const originalWorkletSha256 = process.env.TKR_DESKTOP_SF3_ORIGINAL_WORKLET_SHA256;
  const servedOriginalPayloadSha256 = process.env.TKR_DESKTOP_SF3_SERVED_ORIGINAL_PAYLOAD_SHA256;
  const proofPrefixLines = Number(process.env.TKR_DESKTOP_SF3_PROOF_PREFIX_LINES);
  if (proofWorkletUrl === undefined || originalWorkletSha256 === undefined || servedOriginalPayloadSha256 === undefined
    || !Number.isSafeInteger(proofPrefixLines)) {
    throw new Error("desktop production proof requires isolated worklet identity metadata");
  }
  return {
    bankAsset: "media/game.sf2",
    bankSha256: createHash("sha256").update(bankBytes).digest("hex"),
    midiAsset: "media/vip - title2.mid",
    midiSha256: createHash("sha256").update(midiBytes).digest("hex"),
    proofWorkletUrl,
    originalWorkletSha256,
    servedOriginalPayloadSha256,
    proofPrefixLines,
    missingBankControl: process.env.TKR_DESKTOP_SF3_MISSING_BANK_CONTROL === "1",
  };
}

async function targets(port, expectedUrl, allowAboutBlank = false) {
  let observed = null;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        const list = await response.json();
        observed = observedDesktopTarget(list) ?? observed;
        const page = allowAboutBlank ? selectDesktopBootstrapTarget(list) : selectExpectedDesktopTarget(list, expectedUrl);
        if (page !== null) return { page, observed: page };
      }
    } catch {
      // The port is not listening yet.
    }
    await new Promise((wait) => setTimeout(wait, 100));
  }
  return { page: null, observed };
}
async function nodeDebuggerTarget(port) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        const list = await response.json();
        const main = list.find((entry) => entry.type === "node" && typeof entry.webSocketDebuggerUrl === "string");
        if (main !== undefined) return main.webSocketDebuggerUrl;
      }
    } catch {
      // The main-process inspector has not started yet.
    }
    await new Promise((wait) => setTimeout(wait, 100));
  }
  throw new Error("the Electron main-process inspector did not appear");
}

async function resizeWindowContent(mainDebugger, width, height, area) {
  const expression = `(() => {
    const window = process.mainModule.require("electron").BrowserWindow.getAllWindows()[0];
    if (window === undefined) throw new Error("Electron has no BrowserWindow");
    const [contentWidth, contentHeight] = window.getContentSize();
    window.setContentSize(
      Math.round(contentWidth + ${width} - ${area.width}),
      Math.round(contentHeight + ${height} - ${area.height})
    );
    return window.getContentSize();
  })()`;
  const result = await mainDebugger.send("Runtime.evaluate", { expression, returnByValue: true });
  if (result.exceptionDetails !== undefined) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? JSON.stringify(result.exceptionDetails));
  }
  return result.result.value;
}
async function inspectWindowCapacity(mainDebugger) {
  const result = await mainDebugger.send("Runtime.evaluate", {
    expression: `(() => {
      const { screen } = process.mainModule.require("electron");
      const window = process.mainModule.require("electron").BrowserWindow.getAllWindows()[0];
      if (window === undefined) throw new Error("Electron has no BrowserWindow");
      const bounds = window.getBounds();
      const display = screen.getDisplayMatching(bounds);
      window.setPosition(display.workArea.x, display.workArea.y);
      return {
        bounds: window.getBounds(),
        contentSize: window.getContentSize(),
        workArea: display.workArea,
        workAreaSize: display.workAreaSize,
      };
    })()`,
    returnByValue: true,
  });
  if (result.exceptionDetails !== undefined) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? JSON.stringify(result.exceptionDetails));
  }
  return result.result.value;
}
async function verifyNonIntegerScaleViaEmulation(mainDebugger, page, evaluate, sleep, nativeTarget) {
  const beforeArea = await evaluate(`(() => {
    const area = document.querySelector("#viewport").getBoundingClientRect();
    return { width: area.width, height: area.height };
  })()`);
  const beforeNativeResize = await evaluate("window.__hostConsumed?.length ?? 0");
  const nativeContentSize = await resizeWindowContent(mainDebugger, nativeTarget[0], nativeTarget[1], beforeArea);
  let nativeObservation = null;
  let lastNativeObservation = null;
  for (let attempt = 0; attempt < 40 && nativeObservation === null; attempt += 1) {
    const observation = await evaluate(`(() => {
      const area = document.querySelector("#viewport").getBoundingClientRect();
      const consumed = window.__hostConsumed?.slice(${beforeNativeResize}) ?? [];
      const display = consumed.filter(input => input.event.kind === "host.display").at(-1)?.event.geometry ?? null;
      return { area: { width: area.width, height: area.height }, display, consumedCount: consumed.length, consumedKinds: consumed.slice(-4).map(input => input.event.kind) };
    })()`);
    lastNativeObservation = observation;
    if (Math.abs(observation.area.width - nativeTarget[0]) < 0.5
      && Math.abs(observation.area.height - nativeTarget[1]) < 0.5
      && observation.display !== null
      && Math.abs(observation.display.content.width - observation.area.width) < 0.01
      && Math.abs(observation.display.content.height - observation.area.height) < 0.01) nativeObservation = observation;
    else await sleep(50);
  }
  if (nativeObservation === null) throw new Error(`desktop resize proof could not re-establish a measured native viewport before emulation: ${JSON.stringify({ nativeContentSize, lastNativeObservation })}`);

  const beforeEmulation = await evaluate("window.__hostConsumed?.length ?? 0");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  let emulatedObservation = null;
  try {
    for (let attempt = 0; attempt < 40 && emulatedObservation === null; attempt += 1) {
      const observation = await evaluate(`(() => {
        const area = document.querySelector("#viewport").getBoundingClientRect();
        const display = window.__hostConsumed?.slice(${beforeEmulation}).filter(input => input.event.kind === "host.display").at(-1)?.event.geometry ?? null;
        return { area: { width: area.width, height: area.height }, display };
      })()`);
      const ratio = Math.min(observation.area.width / 640, observation.area.height / 480);
      if (ratio > 1.5 && ratio < 2 && observation.display !== null
        && Math.abs(observation.display.content.width - observation.area.width) < 0.01
        && Math.abs(observation.display.content.height - observation.area.height) < 0.01) emulatedObservation = observation;
      else await sleep(50);
    }
    if (emulatedObservation === null) throw new Error("emulated viewport did not produce a measured 1.5–2.0 scale host.display");
    const geometry = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const area = document.querySelector("#viewport").getBoundingClientRect();
      const canvas = document.querySelector("#screen");
      const view = window.__session.viewSize();
      const display = window.__hostConsumed.slice(${beforeEmulation}).filter(input => input.event.kind === "host.display").at(-1)?.event.geometry ?? null;
      resolve({ area: { width: area.width, height: area.height }, backing: { width: canvas.width, height: canvas.height }, view, display });
    })))`);
    const ratio = Math.min(geometry.area.width / geometry.view.width, geometry.area.height / geometry.view.height);
    const floorScale = Math.floor(ratio);
    const roundedScale = Math.round(ratio);
    const floorWidth = geometry.view.width * floorScale;
    const floorHeight = geometry.view.height * floorScale;
    if (ratio <= 1.5 || ratio >= 2 || floorScale === roundedScale
      || geometry.backing.width !== Math.ceil(geometry.area.width)
      || geometry.backing.height !== Math.ceil(geometry.area.height)
      || geometry.display === null
      || Math.abs(geometry.display.content.width - geometry.area.width) > 0.01
      || Math.abs(geometry.display.content.height - geometry.area.height) > 0.01
      || Math.abs(geometry.display.game.x - (geometry.area.width - floorWidth) / 2) > 0.05
      || Math.abs(geometry.display.game.y - (geometry.area.height - floorHeight) / 2) > 0.05
      || Math.abs(geometry.display.game.width - floorWidth) > 0.05
      || Math.abs(geometry.display.game.height - floorHeight) > 0.05
      || Math.abs(geometry.display.game.width - geometry.view.width * roundedScale) < 0.05
      || Math.abs(geometry.display.game.height - geometry.view.height * roundedScale) < 0.05) {
      throw new Error(`emulated desktop geometry did not prove production floor scaling against round scaling: ${JSON.stringify({ geometry, ratio, floorScale, roundedScale })}`);
    }
    return { kind: "devtools-emulated", ...geometry, ratio, floorScale, roundedScale, nativeArea: nativeObservation.area };
  } finally {
    const beforeRestore = await evaluate("window.__hostConsumed?.length ?? 0");
    await page.send("Emulation.clearDeviceMetricsOverride");
    let restoredObservation = null;
    for (let attempt = 0; attempt < 40 && restoredObservation === null; attempt += 1) {
      const restored = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const area = document.querySelector("#viewport").getBoundingClientRect();
        const canvas = document.querySelector("#screen");
        const display = window.__hostConsumed?.slice(${beforeRestore}).filter(input => input.event.kind === "host.display").at(-1)?.event.geometry ?? null;
        resolve({ area: { width: area.width, height: area.height }, backing: { width: canvas.width, height: canvas.height }, display });
      })))`);
      if (Math.abs(restored.area.width - nativeObservation.area.width) < 0.5
        && Math.abs(restored.area.height - nativeObservation.area.height) < 0.5
        && restored.display !== null
        && Math.abs(restored.display.content.width - restored.area.width) < 0.01
        && Math.abs(restored.display.content.height - restored.area.height) < 0.01
        && restored.backing.width === Math.ceil(restored.area.width)
        && restored.backing.height === Math.ceil(restored.area.height)) restoredObservation = restored;
      else await sleep(50);
    }
    if (restoredObservation === null) throw new Error("clearing desktop viewport emulation did not produce a fresh matching native host.display and ceil backing");
  }
}

const KEY = {
  F3: { key: "F3", code: "F3", windowsVirtualKeyCode: 114, nativeVirtualKeyCode: 114, text: "", unmodifiedText: "" },
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39, text: "", unmodifiedText: "" },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, text: "", unmodifiedText: "" },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37, text: "", unmodifiedText: "" },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38, text: "", unmodifiedText: "" },
};

function removeTemporaryDirectory(directory) {
  if (directory === null) return;
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (error) {
    console.error(`probe-input: left ${directory} behind (${error instanceof Error ? error.message : String(error)})`);
  }
}

async function main() {
  let pkg = null;
  let startupTrace = null;
  let pageMetadata = null;
  let userDataDirectory = null;
  let child = null;
  let page = null;
  let mainDebugger = null;
  let sf3Audio = null;
  const log = [];
  const sleep = (ms) => new Promise((wait) => setTimeout(wait, ms));
  const traceEnabled = !process.argv.includes("--verify-startup-trace-disabled");
  let expectedPackageSha256 = null;
  let expectedPageUrl = null;

  /**
   * Launch Electron, attach both debuggers, and wait until the live page publishes its first status. This is the only
   * phase that is retried: once the page is healthy the probe body runs once, and a renderer that dies mid-probe now
   * rejects through the bounded CDP client instead of hanging (#2169).
   */
  const launch = async (attempt) => {
    const directory = mkdtempSync(join(tmpdir(), "tkr-desktop-input-"));
    const chunks = [];
    let inspectorOutput = "";
    let inspectorPort = null;
    const capture = (chunk) => {
      const text = String(chunk);
      chunks.push(text);
      if (inspectorPort === null) {
        inspectorOutput = `${inspectorOutput}${text}`.slice(-4096);
        const match = /Debugger listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(inspectorOutput);
        if (match !== null) inspectorPort = parseDebuggerPort(match[1]);
      }
    };
    const args = [
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      "--inspect=127.0.0.1:0",
      `--user-data-dir=${directory}`,
      // Attempt 0 keeps the platform's normal setup; a retry forces ANGLE's SwiftShader on a machine whose GPU died.
      ...gpuFallbackArgs(process.platform, attempt),
      dist,
      "--user-data-dir", directory,
      "--serve", root,
      "--game", pkg,
      "--page", "packages/runner-desktop/app/player.html",
      ...(process.argv.includes("--sf3-production") ? ["--tkr-test-defer-navigation"] : []),
      ...(traceEnabled ? ["--tkr-test-startup-trace", "--tkr-test-expected-package-sha256", expectedPackageSha256] : []),
    ];
    const spawned = spawn(
      electronBinary(),
      args,
      {
        cwd: root,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          ELECTRON_ENABLE_LOGGING: "0",
          ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}),
        },
      },
    );
    spawned.once("error", (error) => chunks.push(`Electron failed to start: ${error.message}\n`));
    const closed = new Promise((resolve) => spawned.once("close", (code, signal) => resolve({ code, signal })));
    spawned.stdout.on("data", capture);
    spawned.stderr.on("data", capture);
    let attachedPage = null;
    let attachedDebugger = null;
    try {
      const [browserPort, nodePort] = await Promise.all([
        waitForDebuggerPort("Chromium remote-debugging port", () => browserDebuggingPort(directory), closed),
        waitForDebuggerPort("Node inspector port", () => inspectorPort, closed),
      ]);
      const deferredNavigation = process.argv.includes("--sf3-production");
      const discovery = await targets(browserPort, expectedPageUrl, deferredNavigation);
      const pageTarget = discovery.page;
      if (pageTarget === null) {
        throw await desktopStartupFailure({
          reason: "the exact live player page did not appear on the debugging port",
          target: discovery.observed,
          expectedUrl: expectedPageUrl,
          evaluatePage: async () => { throw new Error("no exact live page target was attached"); },
        });
      }
      attachedPage = connect(pageTarget.webSocketDebuggerUrl);
      attachedDebugger = connect(await nodeDebuggerTarget(nodePort));
      const evaluateOnPage = async (expression, { timeoutMs } = {}) => {
        const result = await attachedPage.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, { timeoutMs });
        if (result.exceptionDetails !== undefined) throw new Error(result.exceptionDetails.text ?? "evaluation failed");
        return result.result.value;
      };
      const startupFailure = async (reason, originalError) => desktopStartupFailure({
        reason,
        originalError,
        target: pageTarget,
        expectedUrl: expectedPageUrl,
        evaluatePage: evaluateOnPage,
      });
      let evaluatePlayer = evaluateOnPage;
      if (deferredNavigation) {
        try {
          if (sf3Audio === null) throw new Error("desktop SF3 proof did not prepare its observer before the player’s first navigation");
          const ownerResult = await attachedDebugger.send("Runtime.evaluate", {
            expression: `(() => {
              const electron = process.mainModule.require("electron");
              return {
                pid: process.pid,
                userDataDirectory: electron.app.getPath("userData"),
                webContentsIds: electron.BrowserWindow.getAllWindows().map(window => window.webContents.id),
              };
            })()`,
            returnByValue: true,
          });
          const owner = ownerResult.result.value;
          const ownerIdentity = {
            pidMatches: owner?.pid === spawned.pid,
            profileMatches: owner?.userDataDirectory === directory,
            webContentsIds: owner?.webContentsIds ?? null,
          };
          if (!ownerIdentity.pidMatches || !ownerIdentity.profileMatches
            || !Array.isArray(owner.webContentsIds) || owner.webContentsIds.length !== 1
            || !Number.isSafeInteger(owner.webContentsIds[0])) {
            throw new Error(`deferred player ownership mismatch: ${JSON.stringify(ownerIdentity)}`);
          }
          let bootstrapPage = null;
          for (let poll = 0; poll < 80; poll += 1) {
            bootstrapPage = await evaluateOnPage(`({
              href: location.href,
              readyState: document.readyState,
              bootstrap: window.__tkrDesktopBootstrap ?? null,
            })`);
            if (isOwnedDesktopBootstrapDocument(bootstrapPage, owner.pid, owner.webContentsIds[0])) break;
            await sleep(50);
          }
          if (!isOwnedDesktopBootstrapDocument(bootstrapPage, owner.pid, owner.webContentsIds[0])) {
            throw new Error(`deferred bootstrap mismatch: ${JSON.stringify({
              href: safeDesktopUrl(bootstrapPage?.href),
              readyState: bootstrapPage?.readyState ?? null,
              bootstrapPresent: bootstrapPage?.bootstrap !== null && bootstrapPage?.bootstrap !== undefined,
              processMatches: bootstrapPage?.bootstrap?.processId === owner.pid,
              webContentsMatches: bootstrapPage?.bootstrap?.webContentsId === owner.webContentsIds[0],
            })}`);
          }
          sf3Audio.proofDocumentToken = await installSf3ProofInstrumentation(attachedPage, sf3Audio);
          const deferredNavigationAcknowledgement = await attachedPage.send("Page.navigate", { url: expectedPageUrl });
          if (deferredNavigationAcknowledgement.errorText !== undefined || typeof deferredNavigationAcknowledgement.frameId !== "string") {
            throw new Error(`CDP navigation acknowledgement rejected: ${JSON.stringify({
              ...ownerIdentity,
              frameId: deferredNavigationAcknowledgement.frameId ?? null,
              errorText: deferredNavigationAcknowledgement.errorText ?? null,
            })}`);
          }
          sf3Audio.proofDocumentContext = await bindSf3ProofDocument(
            attachedPage, deferredNavigationAcknowledgement, sf3Audio, evaluateOnPage, sleep,
          );
          evaluatePlayer = sf3Audio.proofDocumentContext.evaluate;
          // Present the game, not the blank bootstrap, as a user opening this player would.
          // A DOM focus event cannot make an occluded native window visible to the frame scheduler.
          const presentation = await attachedDebugger.send("Runtime.evaluate", {
            expression: `(() => {
              const { BrowserWindow } = process.mainModule.require("electron");
              const window = BrowserWindow.getAllWindows().find(w => w.webContents.id === ${owner.webContentsIds[0]});
              if (!window || window.webContents.getURL() !== ${JSON.stringify(expectedPageUrl)}) return false;
              window.show();
              return window.isVisible();
            })()`,
            returnByValue: true,
          });
          if (presentation.result?.value !== true) throw new Error("the owned game window could not be presented");
        } catch (error) {
          if (error?.name === "DesktopStartupError") throw error;
          throw await startupFailure("deferred navigation ownership/bootstrap/instrumentation failed", error);
        }
      }
      let pageState = null;
      try {
        const observedPage = await waitForExpectedPageUrl(evaluatePlayer, expectedPageUrl, sleep);
        if (observedPage === null) throw new Error("the attached page did not settle at the exact live player URL");
        if (deferredNavigation) {
          await evaluatePlayer("document.querySelector('#screen')?.focus()", { timeoutMs: 1_500 });
        } else {
          await evaluatePlayer("document.querySelector('#screen')?.focus(); window.dispatchEvent(new Event('focus'));", { timeoutMs: 1_500 });
        }
        for (let poll = 0; poll < 80; poll += 1) {
          pageState = await evaluatePlayer("({ href: window.location.href, live: window.__live ?? null, startupTrace: window.__tkrStartupTrace ?? null })", { timeoutMs: 1_500 });
          if (pageState?.href !== expectedPageUrl) throw new Error("the attached page navigated away from the exact live player URL");
          if (pageState?.live?.error !== undefined && pageState.live.error !== null) {
            throw new Error(`the live player reported an error: ${String(pageState.live.error)}`);
          }
          if (hasReadyDesktopStatus(pageState?.live, pageState?.startupTrace, expectedPackageSha256, traceEnabled)) break;
          await sleep(100);
        }
      } catch (error) {
        throw await startupFailure("the live page focus/readiness evaluation failed", error);
      }
      if (!hasAdvancingLiveStatus(pageState?.live)) {
        throw await startupFailure("the live page did not publish an advancing status bound to the requested package");
      }
      if (traceEnabled && !hasReadyDesktopStatus(pageState.live, pageState.startupTrace, expectedPackageSha256, true)) {
        throw await startupFailure("the positive live tick did not carry the complete requested-package startup trace");
      }
      if (!traceEnabled && pageState.startupTrace !== null) {
        throw await startupFailure("the player published a startup trace without the test-only trace flag");
      }
      const startupTrace = traceEnabled ? pageState.startupTrace : null;
      return {
        child: spawned,
        page: attachedPage,
        mainDebugger: attachedDebugger,
        userDataDirectory: directory,
        opened: pageState.live,
        startupTrace,
        log: chunks,
        target: observedDesktopTarget([{ ...pageTarget, url: expectedPageUrl }]),
      };
    } catch (error) {
      await cleanupProbe(spawned, attachedDebugger, attachedPage, directory);
      if (error instanceof Error) error.log = `${chunks.join("")}${error.log ?? ""}`;
      throw error;
    }
  };

  try {
    pkg = packagePath();
    const requestedPackageSha256 = sha256PackageFile(pkg);
    expectedPackageSha256 = rawArgument("--tkr-test-expected-package-sha256") ?? requestedPackageSha256;
    if (!/^[a-f0-9]{64}$/.test(expectedPackageSha256)) throw new Error("the requested desktop package digest must be a lowercase SHA-256");
    expectedPageUrl = desktopPlayerUrl(traceEnabled, expectedPackageSha256);
    if (process.argv.includes("--sf3-production")) {
      const bankKindIndex = process.argv.indexOf("--expected-bank");
      if (bankKindIndex < 0) throw new Error("desktop SF3 production proof requires --expected-bank sf3|sf2");
      sf3Audio = { ...sf3ExpectedAudio(process.argv[bankKindIndex + 1]), expectedPackageSha256, expectedPageUrl };
    }
    const launched = await launchWithRecovery({ attempt: (attempt) => launch(attempt) });
    child = launched.value.child;
    pageMetadata = launched.value.target;
    page = launched.value.page;
    mainDebugger = launched.value.mainDebugger;
    userDataDirectory = launched.value.userDataDirectory;
    const opened = launched.value.opened;
    startupTrace = launched.value.startupTrace;
    log.push(...launched.value.log);

    const evaluate = async (expression, { timeoutMs } = {}) => {
      const result = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, { timeoutMs });
      if (result.exceptionDetails !== undefined) throw new Error(result.exceptionDetails.text ?? "evaluation failed");
      return result.result.value;
    };
    if (!traceEnabled) {
      console.log(JSON.stringify({
        package: basename(pkg),
        traceEnabled: false,
        target: pageMetadata,
        opened: { tick: opened.tick, error: opened.error ?? null },
        startupTrace,
      }, null, 2));
      return;
    }
    if (process.argv.includes("--sf3-production")) {
      const proof = await probeSf3Production(page, evaluate, sleep, sf3Audio);
      console.log(JSON.stringify({ package: basename(pkg), target: pageMetadata, startupTrace, sf3Production: proof }, null, 2));
      return;
    }
    const status = () => evaluate("window.__live ?? null");
    const press = async (name) => {
      const key = KEY[name];
      await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    };
    const keyDown = async (name) => page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...KEY[name] });
    const keyUp = async (name) => page.send("Input.dispatchKeyEvent", { type: "keyUp", ...KEY[name] });

    // The engine consumes keyboard state per input phase, so a back-to-back keydown/keyup pair can fall inside one
    // phase and register nothing (that is what the real run showed before #1122). Wait until the player has stood
    // still over several ticks before taking the position to measure against.
    const settled = async () => {
      let previous = null;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const live = await status();
        const same = previous !== null && previous.x === live.player?.x && previous.y === live.player?.y && live.tick > 30;
        previous = live.player ?? null;
        if (same) return live;
        await sleep(100);
      }
      return null;
    };

    // Before board entry the session has no board and the player may already exist (E-02 creates it at boot); the
    // board key is the honest signal that the game is actually being played. ENTER clears title/message screens.


    const ownershipResult = await mainDebugger.send("Runtime.evaluate", {
      expression: `({ pid: process.pid, userDataDirectory: process.mainModule.require("electron").app.getPath("userData") })`,
      returnByValue: true,
    });
    const ownership = ownershipResult.result.value;
    if (ownership?.pid !== child.pid || ownership?.userDataDirectory !== userDataDirectory) {
      throw new Error(`desktop debugger attached to the wrong Electron process/profile: ${JSON.stringify({
        expectedPid: child.pid,
        expectedUserDataDirectory: userDataDirectory,
        actual: ownership,
      })}`);
    }

    const overlay = async () => evaluate(`({ hidden: document.querySelector("#live-status").hidden,
      width: document.querySelector("#viewport").clientWidth, height: document.querySelector("#viewport").clientHeight,
      windowWidth: innerWidth, windowHeight: innerHeight })`);
    const initialOverlay = await overlay();
    if (!initialOverlay.hidden || initialOverlay.width !== initialOverlay.windowWidth || initialOverlay.height !== initialOverlay.windowHeight) {
      throw new Error(`desktop diagnostics or viewport has the wrong default: ${JSON.stringify(initialOverlay)}`);
    }
    await press("F3");
    const shownOverlay = await overlay();
    if (shownOverlay.hidden || shownOverlay.width !== initialOverlay.width || shownOverlay.height !== initialOverlay.height) {
      throw new Error(`desktop diagnostics changed the viewport: ${JSON.stringify(shownOverlay)}`);
    }
    await press("F3");
    if (!(await overlay()).hidden) throw new Error("desktop diagnostics did not close on F3");

    await evaluate(`(() => {
      const session = window.__session;
      if (session === undefined) throw new Error("desktop player did not publish its live session");
      const engine = session.engine;
      const advance = engine.advance.bind(engine);
      window.__hostConsumed = [];
      engine.advance = (ticks, inputs) => {
        const report = advance(ticks, inputs);
        window.__hostConsumed.push(...report.consumed);
        return report;
      };
    })()`);
    // Resize the real BrowserWindow, not just Chromium's emulated CSS viewport. Use the matched display's work area
    // and the measured window/viewport chrome to choose three distinct content sizes that the display can hold.
    const displayCapacity = await inspectWindowCapacity(mainDebugger);
    const initialArea = await evaluate(`(() => {
      const area = document.querySelector("#viewport").getBoundingClientRect();
      return { width: area.width, height: area.height };
    })()`);
    const maxViewport = {
      width: Math.max(1, displayCapacity.workAreaSize.width - displayCapacity.bounds.width + initialArea.width),
      height: Math.max(1, displayCapacity.workAreaSize.height - displayCapacity.bounds.height + initialArea.height),
    };
    const availableScale = Math.min(maxViewport.width / 960, maxViewport.height / 480);
    const middleScale = Math.min(1, availableScale * 0.75);
    const resizeTargets = [
      [Math.round(640 * middleScale * 0.75), Math.round(480 * middleScale * 0.75)],
      [Math.round(960 * middleScale), Math.round(480 * middleScale)],
      [Math.min(1440, Math.floor(maxViewport.width)), Math.min(900, Math.floor(maxViewport.height))],
    ];
    if (new Set(resizeTargets.map(([width, height]) => `${width}x${height}`)).size !== resizeTargets.length
      || resizeTargets.some(([width, height]) => width > maxViewport.width || height > maxViewport.height)) {
      throw new Error(`desktop work area cannot provide three distinct viewport sizes: ${JSON.stringify({ displayCapacity, maxViewport, resizeTargets })}`);
    }
    const fits = [];
    for (const [targetIndex, [width, height]] of resizeTargets.entries()) {
      const playerBeforeResize = targetIndex === 1 ? await evaluate("window.__live?.player ?? null") : null;
      const beforeArea = await evaluate(`(() => {
        const area = document.querySelector("#viewport").getBoundingClientRect();
        return { width: area.width, height: area.height };
      })()`);
      const consumedBefore = await evaluate("window.__hostConsumed?.length ?? 0");
      const nativeContentSize = await resizeWindowContent(mainDebugger, width, height, beforeArea);

      let resizeObservation = null;
      let lastResizeObservation = null;
      for (let attempt = 0; attempt < 40 && resizeObservation === null; attempt += 1) {
        const observation = await evaluate(`(() => {
          const area = document.querySelector("#viewport").getBoundingClientRect();
          const consumed = window.__hostConsumed?.slice(${consumedBefore}).filter(input => input.event.kind === "host.display").at(-1) ?? null;
          return { area: { width: area.width, height: area.height }, display: consumed?.event.geometry ?? null };
        })()`);
        lastResizeObservation = observation;
        if (Math.abs(observation.area.width - width) < 0.5
          && Math.abs(observation.area.height - height) < 0.5
          && observation.display !== null
          && Math.abs(observation.display.content.width - observation.area.width) < 0.01
          && Math.abs(observation.display.content.height - observation.area.height) < 0.01) resizeObservation = observation;
        else await sleep(50);
      }
      if (resizeObservation === null) {
        throw new Error(`desktop BrowserWindow resize ${width}x${height} did not produce measured content and consumed host.display: ${JSON.stringify({ nativeContentSize, lastResizeObservation })}`);
      }

      const geometry = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const canvas = document.querySelector("#screen");
        const box = canvas.getBoundingClientRect();
        const area = document.querySelector("#viewport").getBoundingClientRect();
        resolve({ backing: { width: canvas.width, height: canvas.height },
          view: window.__session.viewSize(),
          box: { x: box.x, y: box.y, width: box.width, height: box.height },
          area: { x: area.x, y: area.y, width: area.width, height: area.height },
          hostDisplay: window.__hostConsumed.slice(${consumedBefore}).filter(input => input.event.kind === "host.display").at(-1)?.event.geometry ?? null });
      })))`);
      geometry.nativeContentSize = nativeContentSize;
      const { view, backing, box, area } = geometry;
      const ratio = Math.min(area.width / view.width, area.height / view.height);
      if (targetIndex === 2 && maxViewport.width > 960 && maxViewport.height > 720
        && (ratio <= 1.5 || ratio >= 2)) throw new Error(`probe did not reach its non-integer scale boundary: ${ratio}`);
      const scale = ratio >= 1 ? Math.floor(ratio) : ratio;
      const gameWidth = view.width * scale;
      const gameHeight = view.height * scale;
      const hostDisplay = geometry.hostDisplay;
      if (backing.width !== Math.ceil(area.width) || backing.height !== Math.ceil(area.height)
        || Math.abs(box.x - area.x) > 0.05 || Math.abs(box.y - area.y) > 0.05
        || Math.abs(box.width - area.width) > 0.05 || Math.abs(box.height - area.height) > 0.05) {
        throw new Error(`desktop drawing buffer/canvas does not cover measured content using ceil backing: ${JSON.stringify(geometry)}`);
      }
      if (hostDisplay === null
        || Math.abs(hostDisplay.content.width - area.width) > 0.05
        || Math.abs(hostDisplay.content.height - area.height) > 0.05
        || Math.abs(hostDisplay.game.x - (area.width - gameWidth) / 2) > 0.05
        || Math.abs(hostDisplay.game.y - (area.height - gameHeight) / 2) > 0.05
        || Math.abs(hostDisplay.game.width - gameWidth) > 0.05
        || Math.abs(hostDisplay.game.height - gameHeight) > 0.05) {
        throw new Error(`desktop host.display geometry does not match logical frame fit: ${JSON.stringify(geometry)}`);
      }
      fits.push({ requested: { width, height }, ...geometry, marginLeft: Math.floor(hostDisplay.game.x / scale) });
      if (process.argv.includes("--host-metrics") && targetIndex === 1) {
        const expectedMarginLeft = fits[1].marginLeft;
        if (playerBeforeResize === null || playerBeforeResize.x === expectedMarginLeft) {
          throw new Error(`host-metrics script was already at the target margin before the selected resize: ${JSON.stringify({ playerBeforeResize, expectedMarginLeft })}`);
        }
        let scriptPlayer = null;
        for (let attempt = 0; attempt < 40 && scriptPlayer?.x !== expectedMarginLeft; attempt += 1) {
          scriptPlayer = await evaluate("window.__live?.player ?? null");
          if (scriptPlayer?.x !== expectedMarginLeft) await sleep(50);
        }
        if (scriptPlayer?.x !== expectedMarginLeft || scriptPlayer?.y !== 128) {
          throw new Error(`desktop viewportResized script did not place player at independently measured marginWidth(left) ${expectedMarginLeft}: ${JSON.stringify(scriptPlayer)}`);
        }
        fits[fits.length - 1].scriptPlayer = scriptPlayer;
      }
    }
    if (fits[0].marginLeft === fits[1].marginLeft || fits[1].marginLeft <= 0) {
      throw new Error(`desktop marginWidth did not change across feasible viewport sizes: ${JSON.stringify({ maxViewport, fits: fits.map(({ requested, marginLeft }) => ({ requested, marginLeft })) })}`);
    }
    const emulatedScaleBoundary = await verifyNonIntegerScaleViaEmulation(mainDebugger, page, evaluate, sleep, resizeTargets[1]);
    if (process.argv.includes("--host-metrics")) {
      console.log(JSON.stringify({ package: pkg, displayCapacity, maxViewport, emulatedScaleBoundary, opened: { tick: opened.tick, player: opened.player ?? null }, fits }, null, 2));
      return;
    }

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const live = await status();
      if (live.board !== null && live.board !== undefined) break;
      await press("Enter");
      await new Promise((wait) => setTimeout(wait, 600));
    }
    const enteredBoard = await status();
    if (enteredBoard.board === null || enteredBoard.board === undefined) throw new Error("the session never entered a board");
    if ((await settled()) === null) throw new Error("the board never settled to a stable player position");
    const before = await status();
    if (before.player === null || before.player === undefined) throw new Error("the board never showed a player");

    let authoredBoardProof = null;
    if (process.argv.includes("--authored-board")) {
      if (typeof enteredBoard.board !== "string" || !enteredBoard.board.toLowerCase().includes("village")) {
        throw new Error(`authored package did not enter its own village board: ${JSON.stringify(enteredBoard.board)}`);
      }
      const fractionalTarget = resizeTargets[0];
      if (fractionalTarget[0] >= 640 || fractionalTarget[1] >= 480) {
        throw new Error(`authored board proof lacks a sub-1x viewport: ${JSON.stringify(fractionalTarget)}`);
      }
      const beforeFractionalArea = await evaluate(`(() => {
        const area = document.querySelector("#viewport").getBoundingClientRect();
        return { width: area.width, height: area.height };
      })()`);
      await resizeWindowContent(mainDebugger, fractionalTarget[0], fractionalTarget[1], beforeFractionalArea);
      let fractionalGeometry = null;
      let lastFractionalGeometry = null;
      for (let attempt = 0; attempt < 40 && fractionalGeometry === null; attempt += 1) {
        const observation = await evaluate(`(() => {
          const area = document.querySelector("#viewport").getBoundingClientRect();
          const session = window.__session;
          const geometry = session.displayGeometry();
          const view = session.viewSize();
          return { area: { width: area.width, height: area.height }, geometry, view };
        })()`);
        lastFractionalGeometry = observation;
        const scale = Math.min(
          observation.geometry.game.width / observation.view.width,
          observation.geometry.game.height / observation.view.height,
        );
        if (Math.abs(observation.area.width - fractionalTarget[0]) < 0.5
          && Math.abs(observation.area.height - fractionalTarget[1]) < 0.5
          && Math.abs(observation.geometry.content.width - observation.area.width) < 0.01
          && Math.abs(observation.geometry.content.height - observation.area.height) < 0.01
          && scale > 0 && scale < 1) {
          fractionalGeometry = observation;
        } else {
          await sleep(50);
        }
      }
      if (fractionalGeometry === null) {
        throw new Error(`authored board proof did not reach a measured sub-1x viewport: ${JSON.stringify(lastFractionalGeometry)}`);
      }
      const fractionalScale = Math.min(
        fractionalGeometry.geometry.game.width / fractionalGeometry.view.width,
        fractionalGeometry.geometry.game.height / fractionalGeometry.view.height,
      );
      if (fractionalScale >= 1 || fractionalScale <= 0) {
        throw new Error(`authored board proof did not use fractional game scaling: ${fractionalScale}`);
      }

      const expectedGrassColors = JSON.stringify(authoredGrassTerrainColors());
      const boardPixels = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const canvas = document.querySelector("#screen");
        const session = window.__session;
        const gl = canvas?.getContext("webgl2");
        if (canvas === null || !document.contains(canvas) || session === undefined || gl === null || gl === undefined) {
          resolve({ error: "the authored board has no attached WebGL2 canvas or live session" });
          return;
        }
        const pixels = new Uint8Array(canvas.width * canvas.height * 4);
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let nonBlack = 0;
        let frameHash = 2166136261;
        for (let index = 0; index < pixels.length; index += 1) {
          frameHash = Math.imul(frameHash ^ pixels[index], 16777619);
          if (index % 4 === 0 && (pixels[index] !== 0 || pixels[index + 1] !== 0 || pixels[index + 2] !== 0)) nonBlack += 1;
        }
        const view = session.viewSize();
        const geometry = session.displayGeometry();
        const terrainLeft = (view.width - 16 * 32) / 2;
        const terrainTop = (view.height - 12 * 32) / 2;
        const bufferScaleX = canvas.width / geometry.content.width;
        const bufferScaleY = canvas.height / geometry.content.height;
        const hostScaleX = geometry.game.width / view.width;
        const hostScaleY = geometry.game.height / view.height;
        const x0 = Math.max(0, Math.floor((geometry.game.x + terrainLeft * hostScaleX) * bufferScaleX));
        const y0 = Math.max(0, Math.floor((geometry.game.y + terrainTop * hostScaleY) * bufferScaleY));
        const x1 = Math.min(canvas.width, Math.ceil((geometry.game.x + (terrainLeft + 32) * hostScaleX) * bufferScaleX));
        const y1 = Math.min(canvas.height, Math.ceil((geometry.game.y + (terrainTop + 32) * hostScaleY) * bufferScaleY));
        const observed = new Set();
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const offset = ((canvas.height - 1 - y) * canvas.width + x) * 4;
            observed.add([pixels[offset], pixels[offset + 1], pixels[offset + 2]].join(","));
          }
        }
        const expected = ${expectedGrassColors};
        const matched = expected.filter(color => observed.has(color.join(",")));
        resolve({
          width: canvas.width,
          height: canvas.height,
          nonBlack,
          frameHash,
          displayScale: Math.min(hostScaleX, hostScaleY),
          grassTileRegion: { x0, y0, x1, y1 },
          expectedGrassColors: expected.length,
          matchedGrassColors: matched.length,
          observedGrassColors: observed.size,
        });
      })))`);
      if (boardPixels.error !== undefined || boardPixels.width < 1 || boardPixels.height < 1
        || boardPixels.nonBlack <= 1000 || boardPixels.frameHash === 0 || boardPixels.matchedGrassColors < 4) {
        throw new Error(`authored village terrain pixels were not presented on the Electron canvas: ${JSON.stringify(boardPixels)}`);
      }
      authoredBoardProof = {
        packageTitle: "Authored example village",
        board: enteredBoard.board,
        presentedPixels: boardPixels,
      };
    }

    // A direction is only meaningful while a key is pressed (#1122): phase (a) taps once and expects exactly
    // one 32-pixel tile on the tapped axis with no perpendicular drift; phase (b) holds and expects continuous
    // movement (2+ tiles ≈ 64 px) on the same axis with the perpendicular delta near zero, so one big hop or a
    // wrong-axis/diagonal walk cannot impersonate input. Releasing the tap mid-step completes the current tile
    // (core movement contract), which is why a tap held briefly still lands exactly one tile.
    let moved = null;
    const attempts = [];
    // Keyboard movement remains the separate desktop:input proof; this mode targets only authored pixel presentation.
    if (authoredBoardProof === null) {
      let cursor = before.player;
      for (const name of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) {
        await keyDown(name);
        await sleep(100);
        await keyUp(name);
        const tapped = await settled();
        if (tapped === null || tapped.player === null || tapped.player === undefined) throw new Error("the player vanished or never settled during the tap phase");
        await keyDown(name);
        await sleep(1200);
        await keyUp(name);
        const held = await settled();
        if (held === null || held.player === null || held.player === undefined) throw new Error("the player vanished or never settled during the hold phase");
        const verdict = judgeMovement(name, cursor, tapped.player, held.player);
        attempts.push({
          key: name,
          before: cursor,
          afterTap: tapped.player,
          afterHold: held.player,
          tap: verdict.tap,
          hold: verdict.hold,
          tapOk: verdict.tapOk,
          holdOk: verdict.holdOk,
        });
        if (verdict.tapOk && verdict.holdOk) {
          moved = { key: name, tap: verdict.tap, hold: verdict.hold };
          break;
        }
        cursor = held.player;
      }
    }
    const finalTick = (await status()).tick;

    const csp = await probeDesktopCsp(page, evaluate, root, sleep);
    if (/WebAssembly\.instantiate\(\).*violates.*Content Security Policy/i.test(log.join(""))) {
      throw new Error("desktop renderer logged a WebAssembly CSP violation");
    }

    const report = {
      package: basename(pkg),
      error: authoredBoardProof === null && moved === null
        ? "no direction proved a one-tile tap (exactly 32 px on the tapped axis, no perpendicular drift) plus a continued hold (>= 64 px on that axis, perpendicular delta < 16 px)"
        : null,
      tick: finalTick,
      opened: { tick: opened.tick, player: opened.player ?? null },
      startupTrace,
      fits,
      emulatedScaleBoundary,
      attempts,
      moved,
      ...(authoredBoardProof === null ? {} : { authoredBoard: authoredBoardProof }),
      csp,
    };
    console.log(JSON.stringify(report, null, 2));
    if (report.error !== null) process.exitCode = 1;
  } catch (error) {
    console.log(JSON.stringify({
      package: pkg === null ? null : basename(pkg),
      target: pageMetadata,
      startupTrace,
      error: String(error),
      infrastructure: error instanceof InfrastructureError,
      log: `${log.join("")}${error?.log ?? ""}`,
    }, null, 2));
    process.exitCode = 1;
  } finally {
    await cleanupProbe(child, mainDebugger, page, userDataDirectory);
  }
}

await main();
