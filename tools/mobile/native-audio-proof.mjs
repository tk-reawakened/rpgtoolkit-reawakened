import { readFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

const captureAppId = "com.tkreawakened.audiocapture";
const approvedDecoderHash = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
const wasmMagic = [0x00, 0x61, 0x73, 0x6d];

export async function installMobileWasmProvenance(page) {
  let workletResponses = 0;
  const rawWasmResponses = [];
  const responseReadFailures = [];
  const scans = [];
  const context = page.context();
  await context.addInitScript(installWasmProvenance, "page");
  await context.addInitScript(() => {
    const OriginalAudioContext = window.AudioContext;
    if (typeof OriginalAudioContext !== "function") throw new Error("AudioContext is unavailable for mobile provenance instrumentation");
    window.AudioContext = class extends OriginalAudioContext {
      constructor(...args) {
        super(...args);
        window.__tkrMobileAudioContext = this;
      }
    };
  });
  await page.route("**/apps/mobile/audio-worklet.js", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) throw new Error(`mobile AudioWorklet response failed: ${response.status()} ${response.url()}`);
    workletResponses += 1;
    const instrumented = `(${installWasmProvenance.toString()})("worklet");\n${await response.text()}`;
    await route.fulfill({ response, body: instrumented });
  });
  const onResponse = (response) => {
    scans.push((async () => {
      try {
        const body = await response.body();
        const contentType = response.headers()["content-type"]?.toLowerCase() ?? "";
        const beginsWithWasm = body.length >= 4 && wasmMagic.every((byte, index) => body[index] === byte);
        if (contentType.includes("application/wasm") || beginsWithWasm) rawWasmResponses.push(response.url());
      } catch (error) {
        responseReadFailures.push(`${response.url()}: ${String(error)}`);
      }
    })());
  };
  context.on("response", onResponse);
  await page.reload();
  return {
    async collect() {
      await page.waitForTimeout(100);
      await Promise.all(scans);
      if (workletResponses !== 1) throw new Error(`expected one instrumented mobile AudioWorklet response, observed ${workletResponses}`);
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      if (rawWasmResponses.length > 0) throw new Error(`runtime Wasm download response detected: ${JSON.stringify(rawWasmResponses)}`);
      const evidence = await page.evaluate(async ({ expectedHash }) => {
        const provenance = window.__tkrWasmProvenance;
        if (provenance === undefined) throw new Error("page Wasm provenance hook did not install");
        await provenance.flush();
        const expectedWorkletUrl = new URL("/apps/mobile/audio-worklet.js", location.href).href;
        const workletLoads = provenance.workletLoads.filter((load) => new URL(load.url, location.href).href === expectedWorkletUrl);
        if (workletLoads.length !== 1 || workletLoads[0].error !== null) {
          throw new Error(`expected a successful load of the exact shipped mobile worklet: ${JSON.stringify(workletLoads)}`);
        }
        const context = window.__tkrMobileAudioContext;
        if (context === undefined) throw new Error("the mobile player's AudioContext was not observed");
        const probe = new AudioWorkletNode(context, "tkr-wasm-source-probe");
        const mute = context.createGain();
        mute.gain.value = 0;
        probe.connect(mute);
        mute.connect(context.destination);
        let timer;
        const workletUses = await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error("mobile AudioWorklet provenance response timed out")), 10_000);
          probe.port.onmessage = async ({ data }) => {
            if (!Array.isArray(data)) return;
            try {
              const result = await Promise.all(data.map(async (use) => {
                const bytes = use.bytes instanceof Uint8Array ? use.bytes : null;
                const digest = bytes === null ? null : await crypto.subtle.digest("SHA-256", bytes);
                const sha256 = digest === null ? null : [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
                return {
                  operation: String(use.operation ?? ""),
                  source: String(use.source ?? ""),
                  byteLength: bytes?.byteLength ?? null,
                  sha256,
                  unknownBytes: bytes === null || use.unknownBytes === true,
                  negativeControl: use.negativeControl === true,
                };
              }));
              resolve(result);
            } catch (error) {
              reject(error);
            }
          };
          probe.port.postMessage("sources");
        }).finally(() => clearTimeout(timer));
        probe.disconnect();
        mute.disconnect();
        const runtimePageUses = provenance.uses.filter((use) => !use.negativeControl);
        const unknownPageUses = runtimePageUses.filter((use) => use.unknownBytes || use.sha256 === null);
        if (unknownPageUses.length > 0) throw new Error(`unknown page Wasm source failed closed: ${JSON.stringify(unknownPageUses)}`);
        if (runtimePageUses.some((use) => use.sha256 !== expectedHash)) {
          throw new Error(`page runtime Wasm differed from approved decoder: ${JSON.stringify(runtimePageUses)}`);
        }
        if (workletUses.length === 0) throw new Error("the SF3 session did not instantiate Wasm in the mobile AudioWorklet");
        if (workletUses.some((use) => use.unknownBytes || use.negativeControl || use.sha256 !== expectedHash || !use.source.includes("audio-worklet.js"))) {
          throw new Error(`mobile AudioWorklet Wasm provenance does not match the approved decoder: ${JSON.stringify(workletUses)}`);
        }
        return {
          session: {
            timeOrigin: performance.timeOrigin,
            tick: window.__mobile?.tick ?? -1,
            board: window.__mobile?.board ?? null,
          },
          expectedDecoderSha256: expectedHash,
          workletUrl: expectedWorkletUrl,
          workletLoads,
          pageRuntimeUses,
          workletRuntimeUses: workletUses,
        };
      }, { expectedHash: approvedDecoderHash });
      return { ...evidence, rawWasmResponses, responseReadFailures };
    },
    dispose() {
      context.off("response", onResponse);
    },
  };
}

function captureReport(runAdb) {
  const result = runAdb("shell", "run-as", captureAppId, "cat", "files/capture.json");
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`native capture report was unreadable: ${String(error)}; content=${result.stdout.slice(0, 500)}`);
  }
}

function tapSystemStart(xml) {
  const nodes = xml.match(/<node\b[^>]*\/>/g) ?? [];
  for (const node of nodes) {
    const text = node.match(/\btext="([^"]*)"/)?.[1] ?? "";
    const description = node.match(/\bcontent-desc="([^"]*)"/)?.[1] ?? "";
    if (!/^(Start now|Start recording|Start)$/i.test(text) && !/^(Start now|Start recording|Start)$/i.test(description)) continue;
    const bounds = node.match(/\bbounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (bounds === null) throw new Error(`MediaProjection consent start control has no bounds: ${node}`);
    return { x: Math.floor((Number(bounds[1]) + Number(bounds[3])) / 2), y: Math.floor((Number(bounds[2]) + Number(bounds[4])) / 2), label: text || description };
  }
  return null;
}

async function approveMediaProjection({ adb, runAdb, timeoutMs = 30_000 }) {
  const deadline = Date.now() + timeoutMs;
  let lastXml = "";
  while (Date.now() < deadline) {
    runAdb("shell", "rm", "-f", "/sdcard/tkr-audio-consent.xml");
    const dump = runAdb("shell", "uiautomator", "dump", "/sdcard/tkr-audio-consent.xml");
    if (dump.status === 0) {
      const result = runAdb("shell", "cat", "/sdcard/tkr-audio-consent.xml");
      if (result.status === 0) {
        lastXml = result.stdout;
        const start = tapSystemStart(lastXml);
        if (start !== null) {
          adb("shell", "input", "tap", String(start.x), String(start.y));
          return start.label;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Android MediaProjection consent was not approved; system UI did not expose a Start control: ${lastXml.slice(0, 1500)}`);
}

async function waitForCaptureReport(runAdb, predicate, description, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = captureReport(runAdb);
    if (last !== null && predicate(last)) return last;
    if (last?.status === "failed") throw new Error(`native AudioPlaybackCapture failed: ${JSON.stringify(last)}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${description} timed out; last capture report: ${JSON.stringify(last)}`);
}

export async function runAndroidAudioCapture({ adb, runAdb, page, playerAppId, captureApk, enterBoard }) {
  adb("install", "-r", captureApk);
  adb("shell", "pm", "clear", captureAppId);
  adb("shell", "pm", "grant", captureAppId, "android.permission.RECORD_AUDIO");
  adb("shell", "am", "start", "-n", `${captureAppId}/.CaptureActivity`);
  const consentAction = await approveMediaProjection({ adb, runAdb });
  await waitForCaptureReport(runAdb, (report) => report.status === "recording", "starting UID-scoped Android audio capture");
  await page.waitForFunction(() => document.visibilityState === "visible", null, { timeout: 10_000 });
  const before = await page.evaluate(() => ({ timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null }));
  const board = await enterBoard(page);
  await page.waitForTimeout(3_000);
  const after = await page.evaluate(() => {
    window.__tkrDiagnostics?.(true);
    return {
      timeOrigin: performance.timeOrigin,
      tick: window.__mobile?.tick ?? -1,
      board: window.__mobile?.board ?? null,
      fatalError: window.__mobile?.error ?? null,
      statusText: document.querySelector("#live-status")?.textContent ?? "",
      observedAtEpochMs: Date.now(),
    };
  });
  if (after.timeOrigin !== before.timeOrigin) throw new Error(`Android playback changed the instrumented WebView session: ${before.timeOrigin} -> ${after.timeOrigin}`);
  if (after.board === null || after.tick <= before.tick) throw new Error(`SF3 playback did not advance the same mobile live session: ${JSON.stringify({ before, after })}`);
  if (after.fatalError !== null || after.statusText.toLowerCase().includes("audio")) {
    throw new Error(`mobile player reported an audio failure during SF3 playback: ${JSON.stringify(after)}`);
  }
  const capture = runAdb("shell", "am", "broadcast", "-a", "com.tkreawakened.audiocapture.STOP", "-p", captureAppId);
  if (capture.status !== 0) throw new Error(`could not stop the Android audio capture service: ${capture.stderr || capture.stdout}`);
  const finalCapture = await waitForCaptureReport(runAdb, (report) => report.status === "complete", "finishing Android playback capture", 10_000);
  if (finalCapture.targetPackage !== playerAppId || finalCapture.targetUid < 0) {
    throw new Error(`playback capture was not scoped to the shipped player UID: ${JSON.stringify(finalCapture)}`);
  }
  if (finalCapture.targetSdkVersion < 29) {
    throw new Error(`native playback capture did not verify the player's target SDK policy: ${JSON.stringify(finalCapture)}`);
  }
  const captureEndEpochMs = finalCapture.startedAtEpochMs + finalCapture.durationMs;
  if (after.observedAtEpochMs < finalCapture.startedAtEpochMs || after.observedAtEpochMs > captureEndEpochMs) {
    throw new Error(`native output capture did not overlap the measured SF3 playback: ${JSON.stringify({ after, finalCapture })}`);
  }
  if (finalCapture.frames < 24_000 || finalCapture.nonzeroSamples < 4_800 || finalCapture.peakNormalized <= 0 || finalCapture.rmsNormalized <= 0) {
    throw new Error(`native player output was silent or too short: ${JSON.stringify(finalCapture)}`);
  }
  return {
    consentAction,
    capture: finalCapture,
    sameSession: { before, after, boardEntry: board },
    rawPcmPersisted: false,
  };
}
