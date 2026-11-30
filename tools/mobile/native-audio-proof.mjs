import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";

const captureAppId = "com.tkreawakened.audiocapture";
const approvedDecoderHash = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
const wasmMagic = [0x00, 0x61, 0x73, 0x6d];

function installMobileAudioMessageProof() {
  const proof = { sequence: 0, banks: [], midiLoads: [], plays: [] };
  globalThis.__tkrMobileAudioProof = proof;
  const nativeRegisterProcessor = globalThis.registerProcessor;
  if (typeof nativeRegisterProcessor !== "function") throw new Error("AudioWorklet registerProcessor is unavailable");
  globalThis.registerProcessor = (name, Processor) => {
    if (name === "tkr-wasm-source-probe") {
      class MobileAudioProofProbe extends Processor {
        constructor() {
          super();
          const handler = this.port.onmessage;
          this.port.onmessage = (event) => {
            if (event.data === "__tkrMobileAudioProof") {
              this.port.postMessage({
                kind: "mobile-audio-proof",
                banks: proof.banks,
                midiLoads: proof.midiLoads,
                plays: proof.plays,
              });
              return;
            }
            return handler?.call(this.port, event);
          };
        }
      }
      return nativeRegisterProcessor.call(globalThis, name, MobileAudioProofProbe);
    }
    if (name !== "tkr-pcm-processor") return nativeRegisterProcessor.call(globalThis, name, Processor);
    class MobileAudioProofProcessor extends Processor {
      constructor() {
        super();
        const handler = this.port.onmessage;
        this.port.onmessage = (event) => {
          const envelope = event.data;
          const message = envelope?.kind === "message" ? envelope.message : null;
          if (message?.kind === "setBank" && message.bankBytes !== null) {
            const source = message.bankBytes;
            const bytes = source instanceof ArrayBuffer
              ? new Uint8Array(source)
              : ArrayBuffer.isView(source)
                ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
                : null;
            proof.banks.push({
              order: ++proof.sequence,
              bankId: message.bank?.id ?? null,
              bankSha: message.bankSha ?? null,
              bytes: bytes?.slice() ?? null,
              requestedAtEpochMs: Date.now(),
              acceptedOrder: null,
              acceptedAtEpochMs: null,
            });
          } else if (message?.kind === "load" && message.data instanceof Uint8Array
            && message.data.length >= 4 && message.data[0] === 0x4d && message.data[1] === 0x54
            && message.data[2] === 0x68 && message.data[3] === 0x64) {
            proof.midiLoads.push({
              order: ++proof.sequence,
              asset: message.asset,
              voice: message.voice,
              track: message.track,
              bytes: message.data.slice(),
              loadedAtEpochMs: Date.now(),
              readyOrder: null,
              readyAtEpochMs: null,
            });
          } else if (message?.kind === "play") {
            proof.plays.push({
              order: ++proof.sequence,
              voice: message.voice,
              cue: message.cue,
              playedAtEpochMs: Date.now(),
            });
          }
          return handler?.call(this.port, event);
        };
        const postMessage = this.port.postMessage.bind(this.port);
        this.port.postMessage = (message, ...transfer) => {
          if (message?.kind === "bank.accepted") {
            const bankId = message.bank?.id ?? null;
            const pending = [...proof.banks].reverse().find((bank) => bank.bankId === bankId && bank.acceptedOrder === null);
            if (pending !== undefined) {
              pending.acceptedOrder = ++proof.sequence;
              pending.acceptedAtEpochMs = Date.now();
            }
          } else if (message?.kind === "ready") {
            const load = [...proof.midiLoads].reverse().find((midi) => midi.voice === message.voice && midi.readyOrder === null);
            if (load !== undefined) {
              load.readyOrder = ++proof.sequence;
              load.readyAtEpochMs = Date.now();
            }
          }
          return postMessage(message, ...transfer);
        };
      }
    }
    return nativeRegisterProcessor.call(globalThis, name, MobileAudioProofProcessor);
  };
}

function mobileWorkletFromApk(apkPath) {
  const member = "assets/public/apps/mobile/audio-worklet.js";
  const members = execFileSync("unzip", ["-Z1", apkPath], { encoding: "utf8" })
    .split(/\r?\n/)
    .filter((path) => path === member);
  if (members.length !== 1) throw new Error(`expected exactly one ${member} in installed player APK, found ${members.length}`);
  const bytes = execFileSync("unzip", ["-p", apkPath, member], { maxBuffer: 16 * 1024 * 1024 });
  if (bytes.length === 0) throw new Error(`installed player APK contains an empty ${member}`);
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return {
    member,
    source,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

export async function installMobileWasmProvenance(page, {
  apkPath,
  apkSha256,
  expectedBankSha256,
  expectedMidiSha256,
  expectedMidiAsset,
}) {
  const workletAsset = mobileWorkletFromApk(apkPath);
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
    workletResponses += 1;
    const instrumented = `(${installWasmProvenance.toString()})("worklet");\n(${installMobileAudioMessageProof.toString()})();\n${workletAsset.source}`;
    await route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: instrumented });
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
      const evidence = await page.evaluate(async ({ expectedHash, expectedBankSha256, expectedMidiSha256, expectedMidiAsset, apkSha256, workletMember, workletSha256 }) => {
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
        const audioMessages = await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error("mobile worklet audio-message proof timed out")), 10_000);
          probe.port.onmessage = ({ data }) => {
            if (data?.kind === "mobile-audio-proof") resolve(data);
          };
          probe.port.postMessage("__tkrMobileAudioProof");
        }).finally(() => clearTimeout(timer));
        probe.disconnect();
        mute.disconnect();
        const hashBytes = async (value) => {
          const bytes = value instanceof Uint8Array ? value : null;
          if (bytes === null) return null;
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        };
        const banks = await Promise.all(audioMessages.banks.map(async (bank) => ({
          bankId: bank.bankId,
          bankSha: bank.bankSha,
          bytesSha256: await hashBytes(bank.bytes),
          acceptedOrder: bank.acceptedOrder,
          requestedAtEpochMs: bank.requestedAtEpochMs,
          acceptedAtEpochMs: bank.acceptedAtEpochMs,
        })));
        const midiLoads = await Promise.all(audioMessages.midiLoads.map(async (load) => ({
          asset: load.asset,
          voice: load.voice,
          track: load.track,
          sha256: await hashBytes(load.bytes),
          order: load.order,
          readyOrder: load.readyOrder,
          readyAtEpochMs: load.readyAtEpochMs,
        })));
        const acceptedBanks = banks.filter((bank) => bank.bankSha === expectedBankSha256
          && bank.bytesSha256 === expectedBankSha256 && Number.isSafeInteger(bank.acceptedOrder));
        if (acceptedBanks.length !== 1) {
          throw new Error(`worklet did not accept exactly one bank matching the SF3 fixture digest: ${JSON.stringify(banks)}`);
        }
        const matchingMidi = midiLoads.filter((load) => load.asset === expectedMidiAsset
          && load.sha256 === expectedMidiSha256 && Number.isSafeInteger(load.readyOrder));
        const playableCue = matchingMidi.flatMap((load) => audioMessages.plays
          .filter((play) => play.voice === load.voice && play.order > load.readyOrder)
          .map((play) => ({ load, play })))[0];
        if (playableCue === undefined) {
          throw new Error(`worklet did not load, ready and play the expected MIDI cue ${expectedMidiAsset}: ${JSON.stringify({ midiLoads, plays: audioMessages.plays })}`);
        }
        const acceptedBank = acceptedBanks[0];
        if (acceptedBank.acceptedOrder >= playableCue.load.order) {
          throw new Error(`SF3 bank was not accepted before the fixture MIDI cue loaded: ${JSON.stringify({ acceptedBank, cue: playableCue })}`);
        }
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
          workletAsset: {
            apkSha256,
            member: workletMember,
            sha256: workletSha256,
          },
          pageRuntimeUses,
          workletRuntimeUses: workletUses,
          cuePlayback: {
            midiAsset: playableCue.load.asset,
            midiSha256: playableCue.load.sha256,
            voice: playableCue.load.voice,
            track: playableCue.load.track,
            bankId: acceptedBank.bankId,
            bankSha256: acceptedBank.bankSha,
            bankBytesSha256: acceptedBank.bytesSha256,
            bankAcceptedOrder: acceptedBank.acceptedOrder,
            midiLoadOrder: playableCue.load.order,
            workletReadyOrder: playableCue.load.readyOrder,
            playOrder: playableCue.play.order,
            playedAtEpochMs: playableCue.play.playedAtEpochMs,
          },
        };
      }, {
        expectedHash: approvedDecoderHash,
        expectedBankSha256,
        expectedMidiSha256,
        expectedMidiAsset,
        apkSha256,
        workletMember: workletAsset.member,
        workletSha256: workletAsset.sha256,
      });
      return {
        ...evidence,
        rawWasmResponses,
        responseReadFailures,
      };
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
