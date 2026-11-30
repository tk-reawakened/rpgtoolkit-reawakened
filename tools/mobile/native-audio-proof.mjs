import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";
import { assetKey } from "@tk-reawakened/core";

const captureAppId = "com.tkreawakened.audiocapture";
const approvedDecoderHash = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
const wasmMagic = [0x00, 0x61, 0x73, 0x6d];

function installMobileAudioMessageProof() {
  const proof = { sequence: 0, banks: [], loads: [], midiLoads: [], plays: [], controls: [] };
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
                loads: proof.loads,
                midiLoads: proof.midiLoads,
                plays: proof.plays,
                controls: proof.controls,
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
        const processorId = (proof.nextProcessorId ??= 0) + 1;
        proof.nextProcessorId = processorId;
        let activeBank = null;
        const handler = this.port.onmessage;
        this.port.onmessage = (event) => {
          const envelope = event.data;
          const message = envelope?.kind === "message" ? envelope.message : null;
          const order = ++proof.sequence;
          if (message?.kind === "setBank") {
            const source = message.bankBytes;
            const bytes = source instanceof ArrayBuffer
              ? new Uint8Array(source)
              : ArrayBuffer.isView(source)
                ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
                : null;
            proof.banks.push({
              processorId,
              order,
              bankId: message.bank?.id ?? null,
              bankSha: message.bankSha ?? null,
              bytes: bytes?.slice() ?? null,
              requestedAtEpochMs: Date.now(),
              acceptedOrder: null,
              acceptedAtEpochMs: null,
            });
          } else if (message?.kind === "load") {
            const load = {
              processorId,
              order,
              asset: message.asset,
              voice: message.voice,
              track: message.track,
              loadedAtEpochMs: Date.now(),
            };
            proof.loads.push(load);
            if (message.data instanceof Uint8Array && message.data.length >= 4 && message.data[0] === 0x4d
              && message.data[1] === 0x54 && message.data[2] === 0x68 && message.data[3] === 0x64) {
              proof.midiLoads.push({
                ...load,
                bytes: message.data.slice(),
                readyOrder: null,
                readyAtEpochMs: null,
                activeBankAtReady: null,
              });
            }
          } else if (message?.kind === "play") {
            proof.plays.push({
              processorId,
              order,
              voice: message.voice,
              track: message.track,
              cue: message.cue,
              loop: message.loop === true,
              playedAtEpochMs: Date.now(),
            });
          } else if (["stop", "pause", "resume", "setLoop"].includes(message?.kind)) {
            proof.controls.push({ processorId, order, voice: message.voice, kind: message.kind, atEpochMs: Date.now() });
          }
          return handler?.call(this.port, event);
        };
        const postMessage = this.port.postMessage.bind(this.port);
        this.port.postMessage = (message, ...transfer) => {
          const order = ++proof.sequence;
          if (message?.kind === "bank.accepted") {
            const bankId = message.bank?.id ?? null;
            const bankSha = message.bankSha ?? null;
            const pending = proof.banks.find((bank) => bank.processorId === processorId
              && bank.bankId === bankId && (bankSha === null || bank.bankSha === bankSha)
              && bank.acceptedOrder === null);
            if (pending !== undefined) {
              pending.acceptedOrder = order;
              pending.acceptedAtEpochMs = Date.now();
              activeBank = pending;
            }
          } else if (message?.kind === "ready") {
            const load = [...proof.midiLoads].reverse().find((midi) => midi.processorId === processorId
              && midi.voice === message.voice && midi.readyOrder === null);
            if (load !== undefined) {
              load.readyOrder = order;
              load.readyAtEpochMs = Date.now();
              load.activeBankAtReady = activeBank === null ? null : {
                processorId,
                bankId: activeBank.bankId,
                bankSha: activeBank.bankSha,
                acceptedOrder: activeBank.acceptedOrder,
                bytes: activeBank.bytes?.slice() ?? null,
              };
            }
          } else if (message?.kind === "ended") {
            proof.controls.push({ processorId, order, voice: message.voice, kind: "ended", atEpochMs: Date.now() });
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
  const midiAssetKey = assetKey(expectedMidiAsset);
  const rawWasmResponses = [];
  const responseReadFailures = [];
  const scans = [];
  const context = page.context();
  const instrumentedWorklet = `(${installWasmProvenance.toString()})("worklet");\n(${installMobileAudioMessageProof.toString()})();\n${workletAsset.source}`;
  await context.addInitScript(({ targetPath, workletSource }) => {
    const audioWorklet = window.AudioWorklet;
    if (typeof audioWorklet?.prototype?.addModule !== "function") {
      throw new Error("AudioWorklet.addModule is unavailable for mobile provenance instrumentation");
    }
    const nativeAddModule = audioWorklet.prototype.addModule;
    const instrumentation = { requests: [], moduleLoads: [] };
    Object.defineProperty(window, "__tkrMobileWorkletInstrumentation", {
      configurable: false,
      value: instrumentation,
    });
    audioWorklet.prototype.addModule = function(scriptUrl, options) {
      const url = new URL(String(scriptUrl), location.href);
      if (url.origin !== location.origin || url.pathname !== targetPath) {
        return nativeAddModule.call(this, scriptUrl, options);
      }
      instrumentation.requests.push(url.pathname);
      const result = { path: url.pathname, status: "pending" };
      instrumentation.moduleLoads.push(result);
      const blobUrl = URL.createObjectURL(new Blob([workletSource], { type: "text/javascript" }));
      let loading;
      try {
        loading = nativeAddModule.call(this, blobUrl, options);
      } catch (error) {
        result.status = "failed";
        result.error = String(error);
        URL.revokeObjectURL(blobUrl);
        throw error;
      }
      return loading.then(
        () => { result.status = "loaded"; },
        (error) => {
          result.status = "failed";
          result.error = String(error);
          throw error;
        },
      ).finally(() => URL.revokeObjectURL(blobUrl));
    };
  }, { targetPath: "/apps/mobile/audio-worklet.js", workletSource: instrumentedWorklet });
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
  await context.addInitScript((fixtureMidiKey) => {
    const normalize = (value) => String(value).replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
    const NativeNode = window.AudioWorkletNode;
    if (typeof NativeNode !== "function") throw new Error("AudioWorkletNode is unavailable for mobile cue capture");
    window.__tkrMobileOutputMessages = [];
    window.__tkrMobilePendingCuePlay = false;
    window.__tkrMobileReleaseFixtureCue = null;
    window.__tkrMobileOutputGates = [];
    window.__tkrMobileAudioNodeAttempts = [];
    window.AudioWorkletNode = class extends NativeNode {
      constructor(context, name, options) {
        try {
          super(context, name, options);
        } catch (error) {
          if (window.__tkrMobileAudioNodeAttempts.length < 32) {
            window.__tkrMobileAudioNodeAttempts.push({ name, status: "failed", error: String(error) });
          }
          throw error;
        }
        if (window.__tkrMobileAudioNodeAttempts.length < 32) {
          window.__tkrMobileAudioNodeAttempts.push({ name, status: "created", contextState: context.state });
        }
        if (name !== "tkr-pcm-processor") return;
        const gate = context.createGain();
        gate.gain.value = 1;
        window.__tkrMobileOutputGates.push(gate);
        const nativeConnect = this.connect.bind(this);
        let connectedToDestination = false;
        this.connect = (destination, ...args) => {
          if (destination === context.destination) {
            if (!connectedToDestination) {
              nativeConnect(gate, ...args);
              gate.connect(destination);
              connectedToDestination = true;
            }
            return destination;
          }
          return nativeConnect(destination, ...args);
        };
        const nativePost = this.port.postMessage.bind(this.port);
        let fixtureVoice = null;
        let heldPlay = null;
        this.port.postMessage = (message, ...transfer) => {
          const payload = message?.kind === "message" ? message.message : message;
          const observed = window.__tkrMobileOutputMessages;
          if (payload !== null && typeof payload === "object" && typeof payload.kind === "string" && observed.length < 256) {
            const entry = { kind: payload.kind };
            for (const key of ["asset", "voice", "track", "cue", "loop"]) {
              if (payload[key] !== undefined) entry[key] = payload[key];
            }
            if (payload.kind === "load") entry.dataBytes = payload.data?.byteLength ?? null;
            observed.push(entry);
          }
          if (payload?.kind === "load" && normalize(payload.asset) === fixtureMidiKey) fixtureVoice = payload.voice;
          if (payload?.kind === "play" && fixtureVoice !== null && payload.voice === fixtureVoice) {
            if (heldPlay !== null) throw new Error("fixture MIDI cue play was posted more than once before capture");
            heldPlay = { message, transfer };
            window.__tkrMobilePendingCuePlay = true;
            window.__tkrMobileReleaseFixtureCue = () => {
              if (heldPlay === null) throw new Error("fixture MIDI cue play is not pending");
              const pending = heldPlay;
              heldPlay = null;
              window.__tkrMobilePendingCuePlay = false;
              window.__tkrMobileReleaseFixtureCue = null;
              nativePost(pending.message, ...pending.transfer);
            };
            return;
          }
          nativePost(message, ...transfer);
        };
      }
    };
  }, midiAssetKey);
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
      const workletRequestPaths = await page.evaluate(() => window.__tkrMobileWorkletInstrumentation?.requests ?? null);
      if (!Array.isArray(workletRequestPaths) || workletRequestPaths.length !== 1) {
        throw new Error(`expected one instrumented mobile AudioWorklet module, observed ${JSON.stringify(workletRequestPaths)}`);
      }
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
          processorId: bank.processorId,
          bankSha: bank.bankSha,
          bankId: bank.bankId,
          bytesSha256: await hashBytes(bank.bytes),
          acceptedOrder: bank.acceptedOrder,
          requestedAtEpochMs: bank.requestedAtEpochMs,
          acceptedAtEpochMs: bank.acceptedAtEpochMs,
        })));
        const midiLoads = await Promise.all(audioMessages.midiLoads.map(async (load) => ({
          processorId: load.processorId,
          asset: load.asset,
          voice: load.voice,
          track: load.track,
          sha256: await hashBytes(load.bytes),
          order: load.order,
          readyOrder: load.readyOrder,
          readyAtEpochMs: load.readyAtEpochMs,
          activeBankAtReady: load.activeBankAtReady === null ? null : {
            processorId: load.activeBankAtReady.processorId,
            bankId: load.activeBankAtReady.bankId,
            bankSha: load.activeBankAtReady.bankSha,
            bytesSha256: await hashBytes(load.activeBankAtReady.bytes),
            acceptedOrder: load.activeBankAtReady.acceptedOrder,
          },
        })));
        const matchingMidi = midiLoads.filter((load) => load.asset === expectedMidiAsset
          && load.sha256 === expectedMidiSha256 && Number.isSafeInteger(load.readyOrder));
        const playableCue = matchingMidi.flatMap((load) => audioMessages.plays
          .filter((play) => play.processorId === load.processorId && play.voice === load.voice && play.order > load.readyOrder
            && load.activeBankAtReady?.processorId === load.processorId
            && load.activeBankAtReady?.bankSha === expectedBankSha256
            && load.activeBankAtReady.bytesSha256 === expectedBankSha256
            && Number.isSafeInteger(load.activeBankAtReady.acceptedOrder)
            && load.activeBankAtReady.acceptedOrder < load.readyOrder)
          .map((play) => ({ load, play, activeBank: load.activeBankAtReady })))[0];
        if (playableCue === undefined) {
          throw new Error(`worklet did not ready and play the expected MIDI cue using the active SF3 bank at voice readiness: ${JSON.stringify({ midiLoads, plays: audioMessages.plays })}`);
        }
        const activeBank = playableCue.activeBank;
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
          audioEvents: {
            plays: audioMessages.plays.map(({ processorId, order, voice, track, cue, loop, playedAtEpochMs }) => ({
              processorId, order, voice, track, cue, loop, playedAtEpochMs,
            })),
            controls: audioMessages.controls.map(({ processorId, order, voice, kind, atEpochMs }) => ({
              processorId, order, voice, kind, atEpochMs,
            })),
          },
          cuePlayback: {
            processorId: playableCue.load.processorId,
            midiAsset: playableCue.load.asset,
            midiSha256: playableCue.load.sha256,
            voice: playableCue.load.voice,
            track: playableCue.load.track,
            loop: playableCue.play.loop,
            activeBankProcessorId: activeBank.processorId,
            bankId: activeBank.bankId,
            bankSha256: activeBank.bankSha,
            bankBytesSha256: activeBank.bytesSha256,
            bankAcceptedOrder: activeBank.acceptedOrder,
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
        expectedMidiAsset: midiAssetKey,
        apkSha256,
        workletMember: workletAsset.member,
        workletSha256: workletAsset.sha256,
      });
      return {
        ...evidence,
        rawWasmResponses,
        responseReadFailures,
        workletInstrumentationRequests: workletRequestPaths,
      };
    },
    async dispose() {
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

export function selectMediaProjectionControl(xml, playerAppLabel) {
  const nodes = xml.match(/<node\b[^>]*>/g) ?? [];
  const controls = [];
  for (const node of nodes) {
    if (node.match(/\bpackage="([^"]*)"/)?.[1] !== "com.android.systemui") continue;
    const text = node.match(/\btext="([^"]*)"/)?.[1] ?? "";
    const description = node.match(/\bcontent-desc="([^"]*)"/)?.[1] ?? "";
    const label = text || description;
    const isNext = /^Next$/i.test(label);
    const isStart = /^(Start now|Start recording|Start)$/i.test(label);
    const isPlayerTask = node.includes('clickable="true"') && label === playerAppLabel;
    if (!isNext && !isStart && !isPlayerTask) continue;
    const bounds = node.match(/\bbounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (bounds === null) throw new Error(`MediaProjection control "${label}" has no bounds`);
    controls.push({
      x: Math.floor((Number(bounds[1]) + Number(bounds[3])) / 2),
      y: Math.floor((Number(bounds[2]) + Number(bounds[4])) / 2),
      label,
      action: isNext ? "next" : isPlayerTask ? "select-task" : "start",
    });
  }
  return controls.find((control) => control.action === "next")
    ?? controls.find((control) => control.action === "select-task")
    ?? controls.find((control) => control.action === "start")
    ?? null;
}

export async function approveMediaProjection({ adb, runAdb, playerAppLabel, evidenceFile, timeoutMs = 30_000 }) {
  const deadline = Date.now() + timeoutMs;
  let lastXml = "";
  let lastTappedNext = "";
  while (Date.now() < deadline) {
    runAdb("shell", "rm", "-f", "/sdcard/tkr-audio-consent.xml");
    const dump = runAdb("shell", "uiautomator", "dump", "/sdcard/tkr-audio-consent.xml");
    if (dump.status === 0) {
      const result = runAdb("shell", "cat", "/sdcard/tkr-audio-consent.xml");
      if (result.status === 0) {
        lastXml = result.stdout;
        const control = selectMediaProjectionControl(lastXml, playerAppLabel);
        if (control?.action === "next") {
          const fingerprint = `${control.label}:${control.x}:${control.y}:${lastXml}`;
          if (fingerprint !== lastTappedNext) {
            adb("shell", "input", "tap", String(control.x), String(control.y));
            lastTappedNext = fingerprint;
          }
        } else if (control !== null) {
          adb("shell", "input", "tap", String(control.x), String(control.y));
          await waitForCaptureReport(runAdb, (report) => report.status === "recording", "acknowledging MediaProjection capture start", timeoutMs);
          return control.label;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (evidenceFile !== undefined) writeFileSync(evidenceFile, lastXml);
  throw new Error(`Android MediaProjection consent was not approved; SystemUI exposed no progressing Next/player-task/Start control: ${lastXml}`);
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
async function markAudioCaptureWindow(runAdb, description) {
  const previous = captureReport(runAdb);
  if (previous?.status !== "recording" || !Number.isInteger(previous.windowGeneration)) {
    throw new Error(`cannot mark ${description}; native audio capture is not recording: ${JSON.stringify(previous)}`);
  }
  const marked = runAdb("shell", "am", "broadcast", "-a", "com.tkreawakened.audiocapture.MARK", "-p", captureAppId);
  if (marked.status !== 0) throw new Error(`could not mark native audio capture window: ${marked.stderr || marked.stdout}`);
  return waitForCaptureReport(runAdb, (report) => report.status === "recording"
    && report.windowGeneration > previous.windowGeneration && report.samples === 0, `starting ${description}`);
}

export async function runAndroidAudioCapture({ adb, runAdb, page, playerAppId, playerAppLabel, captureApk, enterBoard, evidenceFile }) {
  adb("install", "-r", captureApk);
  adb("shell", "pm", "clear", captureAppId);
  adb("shell", "pm", "grant", captureAppId, "android.permission.RECORD_AUDIO");
  adb("shell", "am", "start", "-n", `${captureAppId}/.CaptureActivity`);
  const consentAction = await approveMediaProjection({ adb, runAdb, playerAppLabel, evidenceFile });
  await page.waitForFunction(() => document.visibilityState === "visible", null, { timeout: 10_000 });
  const before = await page.evaluate(() => ({ timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null }));
  const board = await enterBoard(page);
  try {
    await page.waitForFunction(() => window.__tkrMobilePendingCuePlay === true, null, { timeout: 30_000 });
  } catch (error) {
    const diagnostic = await page.evaluate(() => ({
      board: window.__mobile?.board ?? null,
      tick: window.__mobile?.tick ?? null,
      audioContextState: window.__tkrMobileAudioContext?.state ?? null,
      workletRequests: window.__tkrMobileWorkletInstrumentation?.requests ?? null,
      workletModuleLoads: window.__tkrMobileWorkletInstrumentation?.moduleLoads ?? null,
      audioNodeAttempts: window.__tkrMobileAudioNodeAttempts ?? null,
      outputGateCount: window.__tkrMobileOutputGates?.length ?? null,
      messages: window.__tkrMobileOutputMessages ?? null,
    })).catch((diagnosticError) => ({ diagnosticError: String(diagnosticError) }));
    throw new Error(`fixture MIDI cue was not held before native capture: ${String(error)}; cue diagnostic=${JSON.stringify(diagnostic)}`);
  }
  const positiveWindow = await markAudioCaptureWindow(runAdb, "isolated SF3 cue capture");
  await page.evaluate(() => {
    if (typeof window.__tkrMobileReleaseFixtureCue !== "function") throw new Error("fixture MIDI cue release hook is missing");
    window.__tkrMobileReleaseFixtureCue();
  });
  const positiveCapture = await waitForCaptureReport(runAdb, (report) => report.status === "recording"
    && report.windowGeneration === positiveWindow.windowGeneration && report.durationMs >= 1_000,
  "measuring isolated SF3 cue PCM", 20_000);
  const gateCount = await page.evaluate(() => {
    const gates = window.__tkrMobileOutputGates;
    if (!Array.isArray(gates) || gates.length === 0) throw new Error("mobile output gain gate was not connected to the production PCM worklet");
    for (const gate of gates) gate.gain.setValueAtTime(0, gate.context.currentTime);
    return gates.length;
  });
  const mutedWindow = await markAudioCaptureWindow(runAdb, "muted SF3 cue negative control");
  const mutedControlCapture = await waitForCaptureReport(runAdb, (report) => report.status === "recording"
    && report.windowGeneration === mutedWindow.windowGeneration && report.durationMs >= 1_000,
  "measuring muted SF3 cue output", 20_000);
  await page.evaluate(() => {
    for (const gate of window.__tkrMobileOutputGates ?? []) gate.gain.setValueAtTime(1, gate.context.currentTime);
  });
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
  const stop = runAdb("shell", "am", "broadcast", "-a", "com.tkreawakened.audiocapture.STOP", "-p", captureAppId);
  if (stop.status !== 0) throw new Error(`could not stop the Android audio capture service: ${stop.stderr || stop.stdout}`);
  const finalCapture = await waitForCaptureReport(runAdb, (report) => report.status === "complete", "finishing Android playback capture", 10_000);
  if (finalCapture.targetPackage !== playerAppId || finalCapture.targetUid < 0) {
    throw new Error(`playback capture was not scoped to the shipped player UID: ${JSON.stringify(finalCapture)}`);
  }
  if (finalCapture.targetSdkVersion < 29) {
    throw new Error(`native playback capture did not verify the player's target SDK policy: ${JSON.stringify(finalCapture)}`);
  }
  return {
    consentAction,
    capture: positiveCapture,
    mutedControlCapture,
    outputGateCount: gateCount,
    sameSession: { before, after, boardEntry: board },
    rawPcmPersisted: false,
  };
}
