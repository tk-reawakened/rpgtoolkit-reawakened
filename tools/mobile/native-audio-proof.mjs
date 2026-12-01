import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";
import { assetKey } from "@tk-reawakened/core";
import { mobileWorkletProofPrefix } from "./worklet-proof-observer.mjs";

const captureAppId = "com.tkreawakened.audiocapture";
const approvedDecoderHash = readFileSync(new URL("../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
const wasmMagic = [0x00, 0x61, 0x73, 0x6d];
const workletMember = "assets/public/apps/mobile/audio-worklet.js";
const manifestMember = "assets/public/apps/mobile/audio-worklet.provenance.json";
const rawWasmControlMember = "assets/public/apps/mobile/raw-wasm-control.wasm";
const rawWasmControlBytes = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const alternateProofBankBytes = new Uint8Array(readFileSync(new URL("../../packages/synth/test/fixtures/test-minimal.sf2", import.meta.url)));
const alternateProofMidiBytes = new Uint8Array(readFileSync(new URL("../../packages/synth/test/fixtures/pieces/1-classic-departure.mid", import.meta.url)));
const alternateProofBankSha256 = hash(alternateProofBankBytes);
const alternateProofMidiSha256 = hash(alternateProofMidiBytes);

function apkEntries(apkPath) {
  const entries = execFileSync("unzip", ["-Z1", apkPath], { encoding: "utf8" })
    .split(/\r?\n/).filter((entry) => entry && !entry.endsWith("/"));
  if (new Set(entries).size !== entries.length) throw new Error(`duplicate APK member in ${apkPath}`);
  return entries;
}

function readApkMember(apkPath, member) {
  return execFileSync("unzip", ["-p", apkPath, member.replaceAll("[", "[[]").replaceAll("*", "[*]").replaceAll("?", "[?]")], { maxBuffer: 32 * 1024 * 1024 });
}
export function verifyMobileApkFixture(apkPath, fixture) {
  const packageMember = `assets/public/public/${fixture.package.file}`;
  const descriptorMember = `${packageMember}.json`;
  const packageBytes = readApkMember(apkPath, packageMember);
  const descriptor = JSON.parse(readApkMember(apkPath, descriptorMember).toString("utf8"));
  const packageSha256 = hash(packageBytes);
  if (packageSha256 !== fixture.package.sha256 || descriptor.file !== fixture.package.file
    || descriptor.sha256 !== packageSha256 || descriptor.size !== packageBytes.length
    || descriptor.gameId !== fixture.package.gameId) {
    throw new Error(`APK SF3 fixture package or descriptor does not match independent metadata: ${JSON.stringify({
      packageSha256,
      packageSize: packageBytes.length,
      descriptor,
      expected: fixture.package,
    })}`);
  }
  return { packageMember, descriptorMember, packageSha256, packageSize: packageBytes.length, gameId: descriptor.gameId };
}


/**
 * Verify a proof-only instrumented worklet: the packaged bytes must be the recorded instrumented digest, and removing
 * the recorded prefix must reproduce the recorded unmodified digest exactly. This proves the prefix is additive; it
 * does not claim the running worklet is byte-identical to the shipped one.
 */
export function verifyInstrumentedWorklet(bytes, manifest) {
  const prefix = mobileWorkletProofPrefix();
  if (manifest?.schema !== 1 || manifest.artifact !== "instrumented-test-only" || manifest.member !== workletMember
    || manifest.prefixBytes !== prefix.length || prefix.length >= bytes.length) {
    return { ok: false, reason: `instrumented manifest identity or prefix is unusable: ${JSON.stringify(manifest)}` };
  }
  if (!bytes.subarray(0, prefix.length).equals(prefix)) {
    return { ok: false, reason: "packaged worklet does not start with the checked-in provenance probe" };
  }
  const recovered = bytes.subarray(manifest.prefixBytes);
  const recoveredSha256 = hash(recovered);
  const instrumentedSha256 = hash(bytes);
  if (instrumentedSha256 !== manifest.instrumentedSha256) {
    return { ok: false, reason: `packaged worklet is not the recorded instrumented artifact: ${instrumentedSha256} != ${manifest.instrumentedSha256}` };
  }
  if (recoveredSha256 !== manifest.unmodifiedSha256 || recoveredSha256 !== manifest.recoveredSha256) {
    return { ok: false, reason: `stripping the prefix did not recover the production worklet: ${recoveredSha256} != ${manifest.unmodifiedSha256}` };
  }
  return { ok: true, recoveredSha256, instrumentedSha256: manifest.instrumentedSha256 };
}

export function verifyMobileApkPair(instrumentedApkPath, baselineApkPath, fixture) {
  const baselineEntries = apkEntries(baselineApkPath);
  const instrumentedEntries = apkEntries(instrumentedApkPath);
  if (baselineEntries.includes(manifestMember) || !instrumentedEntries.includes(manifestMember)
    || !baselineEntries.includes(workletMember) || !instrumentedEntries.includes(workletMember)
    || baselineEntries.includes(rawWasmControlMember) || !instrumentedEntries.includes(rawWasmControlMember)) {
    throw new Error("native SF3 proof requires an instrumented APK with a proof-only raw-Wasm control and a separate uninstrumented APK");
  }
  const instrumented = readApkMember(instrumentedApkPath, workletMember);
  const fixtureIdentity = verifyMobileApkFixture(instrumentedApkPath, fixture);
  const manifest = JSON.parse(readApkMember(instrumentedApkPath, manifestMember).toString("utf8"));
  const verified = verifyInstrumentedWorklet(instrumented, manifest);
  if (!verified.ok) throw new Error(verified.reason);
  const rawWasmControl = readApkMember(instrumentedApkPath, rawWasmControlMember);
  if (!rawWasmControl.equals(rawWasmControlBytes)) throw new Error("proof-only APK raw-Wasm control asset has unexpected bytes");
  const baseline = readApkMember(baselineApkPath, workletMember);
  if (!baseline.equals(instrumented.subarray(manifest.prefixBytes))) {
    throw new Error("uninstrumented APK worklet is not byte-identical to the recovered production worklet");
  }
  // Compare every other archive payload, including CSP HTML, player/fixture assets, native config and DEX.
  // APK signing metadata naturally differs when an APK member changes.
  const compare = (member) => member !== workletMember && member !== manifestMember && member !== rawWasmControlMember
    && !/^META-INF\/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC))$/i.test(member);
  const ordinary = baselineEntries.filter(compare).sort();
  const proof = instrumentedEntries.filter(compare).sort();
  if (ordinary.length !== proof.length || ordinary.some((entry, index) => entry !== proof[index])) {
    throw new Error("proof and baseline APK have different payload member lists");
  }
  for (const entry of ordinary) {
    if (!readApkMember(baselineApkPath, entry).equals(readApkMember(instrumentedApkPath, entry))) {
      throw new Error(`proof and baseline APK payload differ: ${entry}`);
    }
  }
  return {
    artifact: "instrumented-test-only",
    member: workletMember,
    prefixBytes: manifest.prefixBytes,
    baselineApkSha256: hash(readFileSync(baselineApkPath)),
    matchingPayloadMembers: ordinary.length,
    rawWasmControlMember,
    rawWasmControlSha256: hash(rawWasmControl),
    fixtureIdentity,
    unmodifiedSha256: verified.recoveredSha256,
    instrumentedSha256: verified.instrumentedSha256,
    recoveredSha256: verified.recoveredSha256,
    runningWorkletByteIdenticalToShipped: false,
  };
}

export async function installMobileWasmProvenance(page, {
  apkPair,
  apkSha256,
  expectedBankSha256,
  expectedMidiSha256,
  expectedMidiAsset,
}) {
  const midiAssetKey = assetKey(expectedMidiAsset);
  const rawWasmResponses = [];
  const responseReadFailures = [];
  const scans = [];
  const context = page.context();
  const rawWasmControlPath = "/apps/mobile/raw-wasm-control.wasm?run=proof";
  const rawWasmControlUrl = new URL(rawWasmControlPath, page.url()).href;
  const rawWasmNegativeControlPath = "/apps/mobile/raw-wasm-control.wasm?run=unexpected";
  const rawWasmNegativeControlUrl = new URL(rawWasmNegativeControlPath, page.url()).href;
  let rawWasmControlDetected = false;
  await context.addInitScript(installWasmProvenance, "page");
  await context.addInitScript(() => {
    const OriginalAudioContext = window.AudioContext;
    if (typeof OriginalAudioContext !== "function") throw new Error("AudioContext is unavailable for mobile provenance instrumentation");
    window.__tkrMobileAudioContextSequence = 0;
    window.__tkrMobileAudioContexts = new Map();
    window.__tkrMobileAudioWorkletLoads = [];
    window.__tkrMobileAudioNodes = new Map();
    window.AudioContext = class extends OriginalAudioContext {
      constructor(...args) {
        super(...args);
        const contextId = ++window.__tkrMobileAudioContextSequence;
        this.__tkrMobileProofContextId = contextId;
        window.__tkrMobileAudioContext = this;
        window.__tkrMobileAudioContexts.set(contextId, this);
        const audioWorklet = this.audioWorklet;
        if (audioWorklet !== undefined && typeof audioWorklet.addModule === "function") {
          const nativeAddModule = audioWorklet.addModule.bind(audioWorklet);
          audioWorklet.addModule = (scriptURL, options) => {
            const load = { contextId, url: String(scriptURL), error: null };
            window.__tkrMobileAudioWorkletLoads.push(load);
            let result;
            try {
              result = nativeAddModule(scriptURL, options);
            } catch (error) {
              load.error = String(error);
              throw error;
            }
            return result.catch((error) => {
              load.error = String(error);
              throw error;
            });
          };
        }
      }
    };
  });
  await context.addInitScript((fixtureMidiKey) => {
    const normalize = (value) => String(value).replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
    const NativeNode = window.AudioWorkletNode;
    if (typeof NativeNode !== "function") throw new Error("AudioWorkletNode is unavailable for mobile cue capture");
    window.__tkrMobileOutputRecords = [];
    window.__tkrMobileWorkletProcessors = 0;
    window.__tkrMobilePendingCuePlay = false;
    window.__tkrMobilePendingCueVoice = null;
    window.__tkrMobileFixtureCueVoice = null;
    window.__tkrMobileFixtureCuePlayAcknowledgement = null;
    window.__tkrMobileReleaseFixtureCue = null;
    window.__tkrMobileOutputGates = [];
    window.__tkrMobileOutputTapProcessorIds = [];
    window.__tkrMobileOutputTaps = new Map();
    window.__tkrMobileAudioNodeSequence = 0;
    window.__tkrMobileAudioNodeAttempts = [];
    window.__tkrMobileNegativeControlMode = false;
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
        const processorId = (window.__tkrMobileWorkletProcessors += 1);
        const contextId = context.__tkrMobileProofContextId;
        if (!Number.isInteger(contextId)) throw new Error("production PCM worklet has no instrumented AudioContext identity");
        const nodeIdentity = `${contextId}:${++window.__tkrMobileAudioNodeSequence}`;
        this.__tkrMobileProofNodeIdentity = nodeIdentity;
        window.__tkrMobileAudioNodes.set(nodeIdentity, { context, contextId, nodeIdentity, processorId, node: this });
        let sequence = 0;
        const record = (entry) => {
          const records = window.__tkrMobileOutputRecords;
          if (records.length >= 512) return null;
          const stored = { processorId, nodeIdentity, seq: ++sequence, atEpochMs: Date.now(), ...entry };
          records.push(stored);
          return stored;
        };
        this.port.addEventListener("message", (event) => {
          const data = event.data;
          if (data?.kind === "tkr.proof.node-identity-ack") return;
          if (data === null || typeof data !== "object" || typeof data.kind !== "string") return;
          const stored = record({
            direction: "in",
            kind: data.kind,
            voice: data.voice ?? null,
            requestOrder: data.requestOrder ?? null,
            lengthTicks: data.lengthTicks ?? null,
            bankSha: data.bankSha ?? null,
            code: data.code ?? null,
          });
          if (data.kind === "tkr.proof.play-ack" && data.voice === window.__tkrMobileFixtureCueVoice
            && data.nodeIdentity === nodeIdentity) {
            window.__tkrMobileFixtureCuePlayAcknowledgement = stored;
          }
        });
        const gate = context.createGain();
        gate.gain.value = 1;
        window.__tkrMobileOutputGates.push(gate);
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        const meterSink = context.createGain();
        meterSink.gain.value = 0;
        analyser.connect(meterSink);
        meterSink.connect(context.destination);
        const meterBuffer = new Float32Array(analyser.fftSize);
        let connectedToTapInput = false;
        let connectedToAnalyser = false;
        let gateConnectedToDestination = false;
        let connectedToDestination = false;
        let connectionGeneration = 0;
        const updateConnectionState = () => {
          const connected = connectedToTapInput && connectedToAnalyser && gateConnectedToDestination;
          if (connected !== connectedToDestination) {
            connectedToDestination = connected;
            connectionGeneration += 1;
          }
        };
        const tap = {
          processorId,
          nodeIdentity,
          context,
          analyser,
          gate,
          meter() {
            analyser.getFloatTimeDomainData(meterBuffer);
            let peak = 0;
            for (const sample of meterBuffer) {
              const magnitude = sample < 0 ? -sample : sample;
              if (magnitude > peak) peak = magnitude;
            }
            return peak;
          },
          get connectedToDestination() {
            return connectedToDestination;
          },
          get connectionGeneration() {
            return connectionGeneration;
          },
        };
        window.__tkrMobileOutputTaps.set(nodeIdentity, tap);
        const nativeConnect = this.connect.bind(this);
        const nativeDisconnect = this.disconnect.bind(this);
        this.connect = (destination, ...args) => {
          if (destination === context.destination) {
            if (!connectedToTapInput) {
              nativeConnect(gate, ...args);
              connectedToTapInput = true;
            }
            if (!connectedToAnalyser) {
              nativeConnect(analyser);
              connectedToAnalyser = true;
            }
            if (!gateConnectedToDestination) {
              gate.connect(destination);
              gateConnectedToDestination = true;
            }
            if (!window.__tkrMobileOutputTapProcessorIds.includes(processorId)) {
              window.__tkrMobileOutputTapProcessorIds.push(processorId);
            }
            updateConnectionState();
            return destination;
          }
          return nativeConnect(destination, ...args);
        };
        this.disconnect = (...args) => {
          if (args.length === 0) {
            const result = nativeDisconnect();
            if (gateConnectedToDestination) gate.disconnect();
            connectedToTapInput = false;
            connectedToAnalyser = false;
            gateConnectedToDestination = false;
            updateConnectionState();
            return result;
          }
          if (args[0] === context.destination) {
            if (connectedToTapInput) nativeDisconnect(gate);
            if (connectedToAnalyser) nativeDisconnect(analyser);
            if (gateConnectedToDestination) gate.disconnect(context.destination);
            connectedToTapInput = false;
            connectedToAnalyser = false;
            gateConnectedToDestination = false;
            updateConnectionState();
            return;
          }
          const result = nativeDisconnect(...args);
          if (args[0] === gate) {
            connectedToTapInput = false;
            if (gateConnectedToDestination) gate.disconnect();
            gateConnectedToDestination = false;
          } else if (args[0] === analyser) {
            connectedToAnalyser = false;
            if (gateConnectedToDestination) gate.disconnect();
            gateConnectedToDestination = false;
          } else if (typeof args[0] === "number") {
            connectedToTapInput = false;
            connectedToAnalyser = false;
            if (gateConnectedToDestination) gate.disconnect();
            gateConnectedToDestination = false;
          }
          updateConnectionState();
          return result;
        };
        const nativePost = this.port.postMessage.bind(this.port);
        nativePost({ kind: "tkr.proof.node-identity", nodeIdentity });
        let fixtureVoice = null;
        let heldPlay = null;
        this.port.postMessage = (message, ...transfer) => {
          const payload = message?.kind === "message" ? message.message : message;
          if (payload !== null && typeof payload === "object" && typeof payload.kind === "string") {
            const entry = { direction: "out", kind: payload.kind };
            for (const key of ["asset", "voice", "track", "cue", "loop", "bankSha"]) {
              if (payload[key] !== undefined) entry[key] = payload[key];
            }
            if (payload.kind === "load") {
              entry.dataBytes = payload.data?.byteLength ?? null;
              if (payload.data instanceof Uint8Array && payload.data.length <= 4096) entry.bytes = Array.from(payload.data);
            }
            const stored = record(entry);
            if (payload?.kind === "play" && window.__tkrMobileNegativeControlMode !== true
              && fixtureVoice !== null && payload.voice === fixtureVoice) {
              const firstHeld = heldPlay === null;
              if (!firstHeld) throw new Error("fixture MIDI cue play was posted more than once before capture");
              heldPlay = { message, transfer, record: stored };
              window.__tkrMobilePendingCuePlay = true;
              window.__tkrMobilePendingCueVoice = payload.voice;
              window.__tkrMobileReleaseFixtureCue = () => {
                if (heldPlay === null) throw new Error("fixture MIDI cue play is not pending");
                const pending = heldPlay;
                heldPlay = null;
                window.__tkrMobilePendingCuePlay = false;
                window.__tkrMobilePendingCueVoice = null;
                window.__tkrMobileReleaseFixtureCue = null;
                if (pending.record !== null) pending.record.atEpochMs = Date.now();
                nativePost(pending.message, ...pending.transfer);
              };
              return;
            }
          }
          if (payload?.kind === "load" && window.__tkrMobileNegativeControlMode !== true
            && normalize(payload.asset) === fixtureMidiKey) {
            fixtureVoice = payload.voice;
            window.__tkrMobileFixtureCueVoice = payload.voice;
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
        const classification = classifyRawWasmResponse(
          response.url(),
          rawWasmControlUrl,
          response.headers()["content-type"] ?? "",
          body,
        );
        if (classification === "control") rawWasmControlDetected = true;
        else if (classification === "unexpected") rawWasmResponses.push(response.url());
      } catch (error) {
        responseReadFailures.push(`${response.url()}: ${String(error)}`);
      }
    })());
  };
  context.on("response", onResponse);
  await page.reload();
  return {
    async collect(selectedNodeIdentity) {
      await page.waitForTimeout(100);
      const rawWasmControl = await page.evaluate(async (path) => {
        const response = await fetch(path);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          ok: response.ok,
          contentType: response.headers.get("content-type") ?? "",
          url: response.url,
          hasWasmMagic: bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109,
        };
      }, rawWasmControlPath);
      await Promise.all(scans);
      if (!rawWasmControl.ok || rawWasmControl.url !== rawWasmControlUrl || !rawWasmControl.contentType.includes("application/wasm") || !rawWasmControl.hasWasmMagic || !rawWasmControlDetected) {
        throw new Error(`Android response observer did not detect the exact raw-Wasm control response: ${JSON.stringify({ expectedUrl: rawWasmControlUrl, rawWasmControl, rawWasmControlDetected })}`);
      }
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      requireNoUnexpectedRawWasmResponses(rawWasmResponses);
      const rawWasmNegativeControl = await page.evaluate(async (path) => {
        const response = await fetch(path);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return {
          ok: response.ok,
          contentType: response.headers.get("content-type") ?? "",
          url: response.url,
          hasWasmMagic: bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 97 && bytes[2] === 115 && bytes[3] === 109,
        };
      }, rawWasmNegativeControlPath);
      await Promise.all(scans);
      const negativeControlResponses = rawWasmResponses.splice(0);
      let negativeControlRejection = null;
      try {
        requireNoUnexpectedRawWasmResponses(negativeControlResponses);
      } catch (error) {
        negativeControlRejection = String(error);
      }
      if (!rawWasmNegativeControl.ok
        || rawWasmNegativeControl.url !== rawWasmNegativeControlUrl
        || !rawWasmNegativeControl.contentType.includes("application/wasm")
        || !rawWasmNegativeControl.hasWasmMagic
        || negativeControlResponses.length !== 1
        || negativeControlResponses[0] !== rawWasmNegativeControlUrl
        || negativeControlRejection === null) {
        throw new Error(`Android response observer did not reject the same raw-Wasm asset with a different query: ${JSON.stringify({
          expectedUrl: rawWasmNegativeControlUrl,
          rawWasmNegativeControl,
          negativeControlResponses,
          negativeControlRejection,
        })}`);
      }
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      const observed = await page.evaluate(async ({ expectedBankSha256, expectedMidiSha256, expectedMidiAsset, alternateBankBytes, alternateMidiBytes, selectedNodeIdentity }) => {
        const provenance = window.__tkrWasmProvenance;
        if (provenance === undefined) throw new Error("page Wasm provenance hook did not install");
        provenance.probeUnknown();
        await provenance.flush();
        const hash = async (bytes) => {
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        };
        const pageUses = await Promise.all(provenance.uses.map(async (use) => ({
          operation: String(use.operation ?? ""),
          source: String(use.source ?? ""),
          byteLength: use.byteLength ?? null,
          sha256: use.sha256 ?? (use.bytes instanceof Uint8Array ? await hash(use.bytes) : null),
          unknownBytes: use.unknownBytes === true,
          negativeControl: use.negativeControl === true,
        })));
        let records = [];
        const selectedAudioNode = window.__tkrMobileAudioNodes?.get(selectedNodeIdentity);
        if (typeof selectedNodeIdentity !== "string" || selectedNodeIdentity.length === 0
          || selectedAudioNode?.nodeIdentity !== selectedNodeIdentity || selectedAudioNode.node?.__tkrMobileProofNodeIdentity !== selectedNodeIdentity
          || selectedAudioNode.context?.__tkrMobileProofContextId !== selectedAudioNode.contextId) {
          throw new Error(`the acknowledged production worklet node has no matching instrumented AudioContext: ${JSON.stringify({ selectedNodeIdentity })}`);
        }
        const audioContext = selectedAudioNode.context;
        let probe;
        try {
          probe = new AudioWorkletNode(audioContext, "tkr-wasm-source-probe");
        } catch (probeError) {
          return {
            session: { timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null },
            selectedContextId: selectedAudioNode.contextId,
            processors: window.__tkrMobileWorkletProcessors ?? 0,
            records,
            pageUses,
            workletUses: [],
            probeError: String(probeError),
            workletLoads: window.__tkrMobileAudioWorkletLoads.map(({ contextId, url, error }) => ({ contextId, url, error })),
          };
        }
        const mute = audioContext.createGain();
        mute.gain.value = 0;
        probe.connect(mute);
        mute.connect(audioContext.destination);
        const request = (command, matches) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`mobile worklet ${command} response timed out`)), 10_000);
          probe.port.onmessage = ({ data }) => {
            if (matches(data)) {
              clearTimeout(timer);
              resolve(data);
            }
          };
          probe.port.postMessage(command);
        });
        let workletUses;
        let workletAudioQuanta = [];
        let workletAudioQuantumOverwrites;
        let workletAudioCaptureWindows;
        try {
          const audio = await request("audio-events", (data) => data?.kind === "audio-events");
          if (audio.overflow) throw new Error("worklet audio observer overflowed before negative controls");
          const bankEvent = audio.events.find((event) => event.nodeIdentity === selectedNodeIdentity
            && event.direction === "out" && event.kind === "setBank"
            && event.bankSha === expectedBankSha256 && event.bankBytes instanceof Uint8Array);
          const midiEvent = audio.events.find((event) => event.nodeIdentity === selectedNodeIdentity
            && event.direction === "out" && event.kind === "load"
            && String(event.asset).replaceAll("\\", "/").toLowerCase() === expectedMidiAsset
            && event.midiBytes instanceof Uint8Array);
          if (bankEvent === undefined || midiEvent === undefined) {
            throw new Error("the live worklet did not expose the exact bank and MIDI bytes needed for negative controls");
          }
          window.__tkrMobileNegativeControlMode = true;
          const controlNode = new AudioWorkletNode(audioContext, "tkr-pcm-processor");
          const controlMute = audioContext.createGain();
          controlMute.gain.value = 0;
          controlNode.connect(controlMute);
          controlMute.connect(audioContext.destination);
          controlNode.port.start();
          const awaitControlMessage = (matches, label) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              controlNode.port.removeEventListener("message", handler);
              reject(new Error(`mobile ${label} control response timed out`));
            }, 10_000);
            const handler = ({ data }) => {
              if (!matches(data)) return;
              clearTimeout(timer);
              controlNode.port.removeEventListener("message", handler);
              resolve(data);
            };
            controlNode.port.addEventListener("message", handler);
          });
          const sendControlMessage = async (message, matches, label) => {
            const response = awaitControlMessage(matches, label);
            controlNode.port.postMessage({ kind: "message", message });
            await response;
          };
          const wrongBankId = "tkr-mobile-negative-wrong-bank";
          const cueControlBankId = "tkr-mobile-negative-wrong-cue";
          const controlBank = (id, bankSha, bankBytes) => ({
            kind: "setBank",
            bankKind: "soundfont",
            bank: { source: "user", id, sha256: null },
            bankBytes,
            bankSha,
          });
          await sendControlMessage(controlBank(wrongBankId, expectedBankSha256, alternateBankBytes),
            (data) => data?.kind === "bank.accepted" && data.bank?.id === wrongBankId, "wrong-bank");
          const wrongBankVoice = 9871;
          await sendControlMessage({
            kind: "load", voice: wrongBankVoice, track: "music", asset: expectedMidiAsset, data: midiEvent.midiBytes,
          }, (data) => data?.kind === "ready" && data.voice === wrongBankVoice, "wrong-bank MIDI");
          await sendControlMessage({
            kind: "play", voice: wrongBankVoice, cue: 1, loop: false, volume: 100, positionTicks: 0,
          }, (data) => data?.kind === "tkr.proof.play-ack" && data.voice === wrongBankVoice, "wrong-bank play");
          await sendControlMessage(controlBank(cueControlBankId, expectedBankSha256, bankEvent.bankBytes),
            (data) => data?.kind === "bank.accepted" && data.bank?.id === cueControlBankId, "wrong-cue bank");
          const wrongCueVoice = 9872;
          await sendControlMessage({
            kind: "load", voice: wrongCueVoice, track: "music", asset: expectedMidiAsset, data: alternateMidiBytes,
          }, (data) => data?.kind === "ready" && data.voice === wrongCueVoice, "wrong-cue MIDI");
          await sendControlMessage({
            kind: "play", voice: wrongCueVoice, cue: 2, loop: false, volume: 100, positionTicks: 0,
          }, (data) => data?.kind === "tkr.proof.play-ack" && data.voice === wrongCueVoice, "wrong-cue play");
          controlNode.port.close();
          controlNode.disconnect();
          controlMute.disconnect();
          window.__tkrMobileNegativeControlMode = false;
          const finalAudio = await request("audio-events", (data) => data?.kind === "audio-events");
          workletAudioQuanta = finalAudio.audioQuanta ?? [];
          workletAudioQuantumOverwrites = finalAudio.audioQuantumOverwrites;
          const selectedCapturePort = selectedAudioNode.node.port;
          workletAudioCaptureWindows = await new Promise((resolve, reject) => {
            const onCaptureEvidence = ({ data }) => {
              if (data?.kind !== "tkr.proof.capture-evidence") return;
              clearTimeout(timeout);
              selectedCapturePort.removeEventListener("message", onCaptureEvidence);
              if (data.nodeIdentity !== selectedNodeIdentity || data.audioCaptureWindows === null
                || typeof data.audioCaptureWindows !== "object" || Array.isArray(data.audioCaptureWindows)) {
                reject(new Error(`selected worklet returned malformed generation-bound capture evidence: ${JSON.stringify(data)}`));
                return;
              }
              resolve(data.audioCaptureWindows);
            };
            const timeout = setTimeout(() => {
              selectedCapturePort.removeEventListener("message", onCaptureEvidence);
              reject(new Error("selected worklet did not return generation-bound capture evidence"));
            }, 10_000);
            selectedCapturePort.addEventListener("message", onCaptureEvidence);
            selectedCapturePort.start();
            selectedCapturePort.postMessage({ kind: "tkr.proof.capture-evidence", nodeIdentity: selectedNodeIdentity });
          });
          if (finalAudio.overflow) throw new Error("worklet audio observer overflowed during negative controls");
          records = await Promise.all(finalAudio.events.map(async ({ bankBytes, midiBytes, ...entry }) => ({
            ...entry,
            bankBytesSha256: bankBytes instanceof Uint8Array ? await hash(bankBytes) : null,
            midiSha256: midiBytes instanceof Uint8Array ? await hash(midiBytes) : null,
          })));
          await request("unknown", (data) => data === "unknown-complete");
          const rawWorkletUses = await request("sources", Array.isArray);
          workletUses = await Promise.all(rawWorkletUses.map(async (use) => {
            const bytes = use.bytes instanceof Uint8Array ? use.bytes : null;
            return {
              operation: String(use.operation ?? ""),
              source: String(use.source ?? ""),
              byteLength: bytes?.byteLength ?? null,
              sha256: bytes === null ? null : await hash(bytes),
              unknownBytes: bytes === null || use.unknownBytes === true,
              negativeControl: use.negativeControl === true,
            };
          }));
        } finally {
          probe.port.close();
          probe.disconnect();
          mute.disconnect();
        }
        return {
          session: { timeOrigin: performance.timeOrigin, tick: window.__mobile?.tick ?? -1, board: window.__mobile?.board ?? null },
          selectedContextId: selectedAudioNode.contextId,
          processors: window.__tkrMobileWorkletProcessors ?? 0,
          nodeAttempts: window.__tkrMobileAudioNodeAttempts ?? [],
          contextState: audioContext.state,
          records,
          pageUses,
          workletUses,
          workletLoads: window.__tkrMobileAudioWorkletLoads.map(({ contextId, url, error }) => ({ contextId, url, error })),
          workletAudioQuanta,
          workletAudioQuantumOverwrites,
          workletAudioCaptureWindows,
        };
      }, {
        expectedBankSha256,
        expectedMidiSha256,
        expectedMidiAsset: midiAssetKey,
        alternateBankBytes: alternateProofBankBytes,
        alternateMidiBytes: alternateProofMidiBytes,
        selectedNodeIdentity,
      });
      await Promise.all(scans);
      if (responseReadFailures.length > 0) throw new Error(`runtime response scan failed closed: ${JSON.stringify(responseReadFailures)}`);
      requireNoUnexpectedRawWasmResponses(rawWasmResponses);
      const workletLoads = selectShippedWorkletLoads(observed.workletLoads, observed.selectedContextId);
      if (observed.processors < 1) {
        throw new Error(`the shipped page created no production PCM worklet: ${JSON.stringify({
          nodeAttempts: observed.nodeAttempts,
          contextState: observed.contextState,
          workletLoads,
        })}`);
      }
      if (workletLoads.length !== 1 || workletLoads[0].error !== null) {
        throw new Error(`expected a successful load of the exact shipped mobile worklet: ${JSON.stringify(workletLoads)}`);
      }
      const pageUnknownWasmControls = requireUnknownWasmControlRejected("page", observed.pageUses, assertMobilePageDecoderUses);
      const pageRuntimeUses = assertMobilePageDecoderUses(observed.pageUses, observed.probeError ?? null);
      const workletUnknownWasmControls = requireUnknownWasmControlRejected("worklet", observed.workletUses, assertMobileWorkletDecoderUses);
      const negativeBankMarker = observed.records.find((record) => record.nodeIdentity !== selectedNodeIdentity
        && record.direction === "out" && record.kind === "setBank" && record.bankId === "tkr-mobile-negative-wrong-bank");
      const negativeCueMarker = observed.records.find((record) => record.nodeIdentity !== selectedNodeIdentity
        && record.direction === "out" && record.kind === "setBank" && record.bankId === "tkr-mobile-negative-wrong-cue");
      if (negativeBankMarker === undefined || negativeCueMarker === undefined
        || negativeBankMarker.nodeIdentity !== negativeCueMarker.nodeIdentity) {
        throw new Error("the live worklet did not report both isolated cue-negative-control bank requests");
      }
      const assertControlTrace = (marker, voice, expectedBankSha, expectedBankBytesSha, expectedMidiSha, expectedAsset, endOrder = Infinity) => {
        const trace = observed.records.filter((record) => record.nodeIdentity === marker.nodeIdentity
          && record.seq >= marker.seq && record.seq < endOrder);
        const accepted = trace.find((record) => record.direction === "in" && record.kind === "bank.accepted"
          && record.requestOrder === marker.seq && record.bankId === marker.bankId);
        const load = trace.find((record) => record.direction === "out" && record.kind === "load" && record.voice === voice);
        const ready = trace.find((record) => record.direction === "in" && record.kind === "ready" && record.voice === voice);
        const play = trace.find((record) => record.direction === "out" && record.kind === "play" && record.voice === voice);
        const playAck = play === undefined ? undefined : trace.find((record) => record.direction === "in"
          && record.kind === "play.acknowledged" && record.requestOrder === play.seq && record.voice === voice);
        if (marker.bankSha !== expectedBankSha || marker.bankBytesSha256 !== expectedBankBytesSha
          || accepted?.applied !== true || load?.midiSha256 !== expectedMidiSha || load.asset !== expectedAsset
          || ready === undefined || play?.activeBankOrder !== marker.seq || playAck === undefined
          || !(marker.seq < accepted.seq && accepted.seq < load.seq && load.seq < ready.seq
            && ready.seq < play.seq && play.seq < playAck.seq)) {
          throw new Error(`mobile negative control did not complete its accepted/ready/play trace: ${JSON.stringify({ marker, accepted, load, ready, play, playAck })}`);
        }
      };
      assertControlTrace(negativeBankMarker, 9871, expectedBankSha256, alternateProofBankSha256, expectedMidiSha256, midiAssetKey, negativeCueMarker.seq);
      assertControlTrace(negativeCueMarker, 9872, expectedBankSha256, expectedBankSha256, alternateProofMidiSha256, midiAssetKey);
      const rejectedByCueSelector = (marker, endOrder = Infinity) => {
        const trace = observed.records.filter((record) => record.nodeIdentity === marker.nodeIdentity
          && record.seq >= marker.seq && record.seq < endOrder);
        try {
          selectExactCue(trace, { expectedBankSha256, expectedMidiSha256, expectedMidiAsset: midiAssetKey });
        } catch (error) {
          return { processorId: marker.processorId, rejected: true, reason: String(error) };
        }
        throw new Error(`live cue selector accepted a negative control: ${marker.bankId}`);
      };
      const cueNegativeControls = {
        wrongBank: { ...rejectedByCueSelector(negativeBankMarker, negativeCueMarker.seq), bankBytesSha256: alternateProofBankSha256 },
        wrongCue: { ...rejectedByCueSelector(negativeCueMarker), midiSha256: alternateProofMidiSha256 },
      };
      const cue = selectExactCue(observed.records.filter((record) => record.nodeIdentity === selectedNodeIdentity), {
        expectedBankSha256,
        expectedMidiSha256,
        expectedMidiAsset: midiAssetKey,
      });
      const plays = observed.records
        .filter((record) => record.direction === "out" && record.kind === "play")
        .map(({ processorId, nodeIdentity, seq, voice, track, cue: cueId, loop, atEpochMs }) => ({
          processorId, nodeIdentity, order: seq, voice, track, cue: cueId ?? null, loop: loop === true, playedAtEpochMs: atEpochMs,
        }));
      const controls = observed.records
        .filter((record) => (record.direction === "out" && ["setBank", "stop", "pause", "resume", "setLoop"].includes(record.kind))
          || (record.direction === "in" && ["ended", "decoder.error"].includes(record.kind)))
        .map(({ processorId, nodeIdentity, seq, voice, kind, atEpochMs }) => ({ processorId, nodeIdentity, order: seq, voice, kind, atEpochMs }));
      const workletRuntimeUses = assertMobileWorkletDecoderUses(observed.workletUses, observed.probeError ?? null);
      const evidence = {
        session: observed.session,
        expectedDecoderSha256: approvedDecoderHash,
        workletUrl: workletLoads[0].url,
        workletLoads,
        workletAsset: {
          apkSha256,
          ...apkPair,
        },
        pageUnknownWasmControls,
        workletUnknownWasmControls,
        rawWasmDownloadControl: { path: rawWasmControlPath, url: rawWasmControlUrl, ...rawWasmControl, observedByResponseScanner: rawWasmControlDetected },
        rawWasmNegativeControl: {
          path: rawWasmNegativeControlPath,
          url: rawWasmNegativeControlUrl,
          ...rawWasmNegativeControl,
          observedResponseUrls: negativeControlResponses,
          rejectedByRuntimeVerdict: negativeControlRejection !== null,
          rejection: negativeControlRejection,
        },
        cueNegativeControls,
        pageRuntimeUses,
        workletRuntimeUses,
        workletOutputQuanta: observed.workletAudioQuanta.filter((quantum) => quantum.nodeIdentity === selectedNodeIdentity),
        workletOutputQuantumOverwrites: observed.workletAudioQuantumOverwrites,
        workletOutputCaptureWindows: observed.workletAudioCaptureWindows,
        audioEvents: { plays, controls },
        cuePlayback: cue,
      };
      return {
        ...evidence,
        rawWasmResponses,
        responseReadFailures,
      };
    },
    async dispose() {
      context.off("response", onResponse);
    },
  };
}

export function isRawWasmResponse(contentType, body) {
  return contentType.toLowerCase().includes("application/wasm")
    || wasmMagic.every((byte, index) => body[index] === byte);
}
export function isRawWasmControlResponse(responseUrl, controlUrl) {
  return responseUrl === controlUrl;
}
export function classifyRawWasmResponse(responseUrl, controlUrl, contentType, body) {
  if (!isRawWasmResponse(contentType, body)) return "not-wasm";
  return isRawWasmControlResponse(responseUrl, controlUrl) ? "control" : "unexpected";
}
export function requireNoUnexpectedRawWasmResponses(responses) {
  if (responses.length > 0) throw new Error(`runtime Wasm download response detected: ${JSON.stringify(responses)}`);
}

export function requireUnknownWasmControlRejected(label, uses, validate) {
  const controls = uses.filter((use) => use.negativeControl && use.unknownBytes);
  if (controls.length !== 1) {
    throw new Error(`the ${label} observation-boundary unknown-Wasm control was not observed exactly once: ${JSON.stringify(controls)}`);
  }
  try {
    validate(controls.map((use) => ({ ...use, negativeControl: false })));
  } catch (error) {
    return controls.map((use) => ({ ...use, rejected: true, rejection: String(error) }));
  }
  throw new Error(`the ${label} runtime validator accepted its unknown-Wasm observation-boundary control`);
}

export function assertMobilePageDecoderUses(uses, probeError = null) {
  const runtime = uses.filter((use) => !use.negativeControl);
  if (runtime.length === 0) {
    throw new Error(`the SF3 session did not instantiate Wasm in the mobile page realm: ${probeError ?? "no runtime uses"}`);
  }
  if (runtime.some((use) => use.unknownBytes || use.sha256 !== approvedDecoderHash)) {
    throw new Error(`mobile page Wasm provenance does not match the approved decoder: ${JSON.stringify(runtime)}`);
  }
  return runtime;
}

export function assertMobileWorkletDecoderUses(uses, probeError = null) {
  const runtime = uses.filter((use) => !use.negativeControl);
  if (runtime.length === 0) {
    throw new Error(`the SF3 session did not instantiate Wasm inside the mobile AudioWorklet: ${probeError ?? "no runtime uses"}`);
  }
  if (runtime.some((use) => use.unknownBytes || use.sha256 !== approvedDecoderHash || !use.source.includes("audio-worklet.js"))) {
    throw new Error(`mobile AudioWorklet Wasm provenance does not match the approved decoder: ${JSON.stringify(runtime)}`);
  }
  return runtime;
}

/**
 * Decide whether the native capture proved the isolated SF3 cue. The meaningful contract is a non-silent
 * positive window contrasted with an exactly silent muted window; a sample-count density floor would only
 * encode how busy one bank happens to be, so it is not used.
 */
export function classifyCueCapture({ positive, muted, minFrames = 24_000 }) {
  if (!(positive.frames >= minFrames)) return { ok: false, reason: `positive window too short: ${JSON.stringify(positive)}` };
  if (!(positive.nonzeroSamples > 0) || !(positive.peakNormalized > 0) || !(positive.rmsNormalized > 0)) {
    return { ok: false, reason: `positive window silent: ${JSON.stringify(positive)}` };
  }
  if (!(positive.peakNormalized >= 1 / 32768)) {
    return { ok: false, reason: `positive window below one 16-bit step: ${JSON.stringify(positive)}` };
  }
  if (muted === undefined || muted === null) return { ok: false, reason: "muted control missing" };
  if (!(muted.frames >= minFrames)) return { ok: false, reason: `muted window too short: ${JSON.stringify(muted)}` };
  if (muted.nonzeroSamples !== 0 || muted.peakNormalized !== 0 || muted.rmsNormalized !== 0) {
    return { ok: false, reason: `muted window not silent: ${JSON.stringify(muted)}` };
  }
  return { ok: true };
}

/**
 * The shipped page calls `AudioWorklet.addModule` with a root-relative URL, so provenance records that
 * relative string. Resolve every recorded URL against the page origin before matching the packaged module.
 */
export function selectShippedWorkletLoads(loads, contextId) {
  if (!Number.isInteger(contextId)) return [];
  return loads.filter((load) => {
    if (load.contextId !== contextId) return false;
    try {
      return new URL(String(load.url), "https://localhost/").pathname === "/apps/mobile/audio-worklet.js";
    } catch {
      return false;
    }
  });
}

// An acknowledgement identifies the received bank request, not the sender's claimed active bank.
export function selectExactCue(records, { expectedBankSha256, expectedMidiSha256, expectedMidiAsset }) {
  const byNodeIdentity = new Map();
  for (const record of records) {
    if (typeof record.nodeIdentity !== "string" || record.nodeIdentity.length === 0) continue;
    const list = byNodeIdentity.get(record.nodeIdentity) ?? [];
    list.push(record);
    byNodeIdentity.set(record.nodeIdentity, list);
  }
  for (const [nodeIdentity, list] of byNodeIdentity) {
    const ordered = [...list].sort((left, right) => left.seq - right.seq);
    let latestBank = null;
    let accepted = null;
    const voices = new Map();
    const pendingPlays = new Map();
    for (const record of ordered) {
      if (record.direction === "out" && record.kind === "setBank") {
        latestBank = record;
        accepted = null;
      } else if (record.direction === "in" && record.kind === "bank.accepted") {
        accepted = latestBank !== null && record.applied === true && record.requestOrder === latestBank.seq
          && record.bankId === latestBank.bankId && typeof latestBank.bankId === "string"
          && latestBank.bankSha === expectedBankSha256 && latestBank.bankBytesSha256 === expectedBankSha256 ? record : null;
      } else if (record.direction === "out" && record.kind === "load") {
        voices.set(record.voice, { load: record, ready: null, accepted: null });
      } else if (record.direction === "in" && record.kind === "ready") {
        const voice = voices.get(record.voice);
        if (voice !== undefined) {
          voice.ready = record;
          voice.accepted = accepted?.requestOrder === record.activeBankOrder ? accepted : null;
        }
      } else if (record.direction === "out" && record.kind === "play") {
        const voice = voices.get(record.voice);
        if (!voice?.ready || accepted === null || voice.accepted !== accepted || accepted.requestOrder !== record.activeBankOrder
          || voice.load.asset !== expectedMidiAsset || voice.load.midiSha256 !== expectedMidiSha256) continue;
        pendingPlays.set(record.seq, {
          processorId: record.processorId,
          nodeIdentity,
          midiAsset: voice.load.asset,
          midiSha256: voice.load.midiSha256,
          voice: record.voice,
          track: voice.load.track,
          loop: record.loop === true,
          bankId: accepted.bankId,
          bankSha256: latestBank.bankSha,
          bankBytesSha256: latestBank.bankBytesSha256,
          bankRequestOrder: latestBank.seq,
          bankAcceptedOrder: accepted.seq,
          midiLoadOrder: voice.load.seq,
          workletReadyOrder: voice.ready.seq,
          playOrder: record.seq,
          playedAtEpochMs: record.atEpochMs,
        });
      } else if (record.direction === "in" && record.kind === "play.acknowledged") {
        const cue = pendingPlays.get(record.requestOrder);
        if (cue !== undefined && record.voice === cue.voice && record.activeBankOrder === cue.bankRequestOrder) {
          return {
            ...cue,
            playAcknowledgementOrder: record.seq,
            acknowledgedAtEpochMs: record.atEpochMs,
          };
        }
        pendingPlays.delete(record.requestOrder);
      } else if (record.kind === "stop" || record.kind === "ended" || record.kind === "error") {
        voices.delete(record.voice);
        for (const [order, cue] of pendingPlays) if (cue.voice === record.voice) pendingPlays.delete(order);
      }
    }
  }
  throw new Error(`the shipped page did not send the exact fixture MIDI cue under the expected SF3 bank or its play acknowledgement: ${JSON.stringify(records)}`);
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
async function markWorkletCaptureGeneration(page, acknowledgement, generation, active) {
  return page.evaluate(({ acknowledgement, generation, active }) => new Promise((resolve, reject) => {
    const entry = window.__tkrMobileAudioNodes?.get(acknowledgement.nodeIdentity);
    const node = entry?.node;
    if (entry?.nodeIdentity !== acknowledgement.nodeIdentity
      || entry?.processorId !== acknowledgement.processorId || node === undefined) {
      reject(new Error(`selected cue processor/context is unavailable for native capture generation ${generation}`));
      return;
    }
    const timer = setTimeout(() => {
      node.port.removeEventListener("message", receive);
      reject(new Error(`selected worklet did not acknowledge native capture generation ${generation}`));
    }, 10_000);
    const receive = ({ data }) => {
      if (data?.kind !== "tkr.proof.capture-window-ack" || data.generation !== generation) return;
      clearTimeout(timer);
      node.port.removeEventListener("message", receive);
      if (data.nodeIdentity !== acknowledgement.nodeIdentity || data.active !== active) {
        reject(new Error(`selected worklet acknowledged the wrong capture context/state: ${JSON.stringify(data)}`));
        return;
      }
      if (!Number.isSafeInteger(data.currentFrame) || !Number.isInteger(data.sampleRate) || data.sampleRate <= 0
        || !Number.isFinite(data.clockEpochMs)) {
        reject(new Error(`selected worklet capture clock is unknown: ${JSON.stringify(data)}`));
        return;
      }
      resolve({ generation, active, nodeIdentity: data.nodeIdentity, currentFrame: data.currentFrame,
        sampleRate: data.sampleRate, clockEpochMs: data.clockEpochMs, acknowledgedAtEpochMs: Date.now() });
    };
    node.port.addEventListener("message", receive);
    node.port.start();
    node.port.postMessage({ kind: "tkr.proof.capture-window", generation, active });
  }), { acknowledgement, generation, active });
}

export function summarizeWorkletQuantumOutput(quanta, nodeIdentity, capture, overwrites) {
  const start = capture.startedAtEpochMs;
  const end = start + capture.durationMs;
  const generation = capture.windowGeneration;
  const tagged = quanta.filter((quantum) => quantum.captureGeneration === generation);
  const clockKnown = tagged.length > 0 && tagged.every((quantum) => Number.isSafeInteger(quantum.currentFrame)
    && Number.isInteger(quantum.sampleRate) && quantum.sampleRate > 0 && Number.isFinite(quantum.clockEpochMs)
    && Number.isInteger(quantum.frames) && quantum.frames > 0);
  const workletSampleRate = clockKnown ? tagged[0].sampleRate : null;
  const clockConsistent = clockKnown && tagged.every((quantum) => quantum.sampleRate === workletSampleRate);
  const frameClockToleranceMs = 20;
  const frameClockDurationMs = clockKnown
    ? (tagged.at(-1).currentFrame + tagged.at(-1).frames - tagged[0].currentFrame) * 1_000 / workletSampleRate : 0;
  const wallClockDurationMs = clockKnown
    ? tagged.at(-1).clockEpochMs - tagged[0].clockEpochMs + tagged.at(-1).frames * 1_000 / workletSampleRate : 0;
  const frameClockDriftRatio = frameClockDurationMs > 0 ? wallClockDurationMs / frameClockDurationMs : 0;
  let frameSequenceGapCount = 0;
  let frameClockDiscontinuityCount = 0;
  let maxFrameClockDeltaErrorMs = 0;
  if (clockConsistent) {
    for (let index = 1; index < tagged.length; index += 1) {
      const quantum = tagged[index];
      const previous = tagged[index - 1];
      const frameDelta = quantum.currentFrame - previous.currentFrame;
      const wallDeltaMs = quantum.clockEpochMs - previous.clockEpochMs;
      const frameDeltaMs = previous.frames * 1_000 / workletSampleRate;
      const deltaErrorMs = Math.abs(wallDeltaMs - frameDeltaMs);
      if (quantum.seq !== previous.seq + 1 || frameDelta !== previous.frames) frameSequenceGapCount += 1;
      if (wallDeltaMs < 0 || deltaErrorMs > frameClockToleranceMs) frameClockDiscontinuityCount += 1;
      maxFrameClockDeltaErrorMs = Math.max(maxFrameClockDeltaErrorMs, deltaErrorMs);
    }
  }
  const frameClockConsistent = clockConsistent && frameClockDriftRatio >= 0.9 && frameClockDriftRatio <= 1.1
    && frameSequenceGapCount === 0 && frameClockDiscontinuityCount === 0;
  const frameClockGuardMs = frameClockToleranceMs;
  const intervals = clockKnown ? tagged.map((quantum) => {
    const captureStartFrame = quantum.currentFrame
      + Math.ceil((start - quantum.clockEpochMs + frameClockGuardMs) * quantum.sampleRate / 1_000);
    const captureEndFrame = quantum.currentFrame
      + Math.floor((end - quantum.clockEpochMs - frameClockGuardMs) * quantum.sampleRate / 1_000);
    const quantumEndFrame = quantum.currentFrame + quantum.frames;
    const overlaps = quantum.currentFrame < captureEndFrame && quantumEndFrame > captureStartFrame;
    return { quantum, overlaps, contained: quantum.currentFrame >= captureStartFrame && quantumEndFrame <= captureEndFrame };
  }) : [];
  const matching = intervals.filter(({ quantum, contained }) => quantum.nodeIdentity === nodeIdentity && contained)
    .map(({ quantum }) => quantum);
  const partialBoundaryQuantumCount = intervals.filter(({ quantum, overlaps, contained }) =>
    quantum.nodeIdentity === nodeIdentity && overlaps && !contained).length;
  const frames = matching.reduce((total, quantum) => total + quantum.frames, 0);
  const expectedFrames = frameClockConsistent ? Math.round(workletSampleRate * capture.durationMs / 1_000) : 0;
  const coverage = expectedFrames > 0 ? frames / expectedFrames : 0;
  const nativeExpectedFrames = Math.round(capture.sampleRate * capture.durationMs / 1_000);
  const nativeFrameCoverage = nativeExpectedFrames > 0 ? capture.frames / nativeExpectedFrames : 0;
  const sequenceComplete = matching.length > 0 && matching.every((quantum, index) => Number.isInteger(quantum.seq)
    && (index === 0 || quantum.seq === matching[index - 1].seq + 1));
  const valid = Number.isInteger(generation) && generation > 0 && typeof nodeIdentity === "string"
    && Number.isFinite(start) && Number.isFinite(end) && end > start
    && Number.isInteger(capture.sampleRate) && capture.sampleRate > 0
    && Number.isInteger(capture.frames) && capture.frames > 0
    && Number.isInteger(overwrites) && overwrites === 0
    && nativeFrameCoverage >= 0.95 && nativeFrameCoverage <= 1.05
    && tagged.length > 0 && tagged.every((quantum) => quantum.nodeIdentity === nodeIdentity)
    && frameClockConsistent && matching.length > 0 && sequenceComplete && coverage >= 0.95 && coverage <= 1.05
    && matching.every((quantum) => Number.isInteger(quantum.channels) && quantum.channels > 0
      && Number.isFinite(quantum.peak) && quantum.peak >= 0);
  const reason = !Number.isInteger(overwrites) ? "worklet quantum overwrite count is missing or malformed"
    : overwrites !== 0 ? "worklet quantum ring overflowed"
      : tagged.length === 0 ? "no worklet quanta carry the native capture generation"
        : tagged.some((quantum) => quantum.nodeIdentity !== nodeIdentity) ? "capture generation appeared on a different worklet/context"
          : !clockKnown ? "selected worklet frame clock data is missing or malformed"
            : !clockConsistent ? "selected worklet sample rate is inconsistent"
              : frameSequenceGapCount > 0 ? "selected worklet frame sequence has gaps"
                : frameClockDiscontinuityCount > 0 ? "selected worklet clock has discontinuities"
                  : frameClockDriftRatio < 0.9 || frameClockDriftRatio > 1.1
                    ? "selected worklet clock drift is outside the accepted range"
            : matching.length === 0 ? "no complete selected-worklet quantum falls inside the native capture window"
              : !sequenceComplete ? "selected-worklet quantum sequence is incomplete"
                : nativeFrameCoverage < 0.95 || nativeFrameCoverage > 1.05 || coverage < 0.95 || coverage > 1.05
                  ? "selected-worklet frame coverage does not match native capture duration"
                  : !valid ? "worklet capture evidence is incomplete or malformed" : null;
  return {
    valid,
    reason,
    windowGeneration: generation,
    nodeIdentity,
    startedAtEpochMs: start,
    endedAtEpochMs: end,
    frameClockGuardMs,
    frameClockDriftRatio,
    workletSampleRate,
    expectedFrames,
    frames,
    frameSequenceGapCount,
    frameClockDiscontinuityCount,
    maxFrameClockDeltaErrorMs,
    frameCoverage: coverage,
    partialBoundaryQuantumCount,
    quantumCount: matching.length,
    peak: matching.length === 0 ? null : matching.reduce((peak, quantum) => Math.max(peak, quantum.peak), 0),
    nonzeroQuanta: matching.filter((quantum) => quantum.peak > 0).length,
    firstQuantumFrame: matching.length === 0 ? null : matching[0].currentFrame,
    lastQuantumEndFrame: matching.length === 0 ? null : matching.at(-1).currentFrame + matching.at(-1).frames,
    overwriteCount: overwrites,
    taggedQuantumCount: tagged.length,
  };
}
async function startRenderedPcmSampler(page, selectedCueAcknowledgement) {
  return page.evaluate((acknowledgement) => {
    if (window.__tkrMobileRenderedPcmSampler !== undefined) throw new Error("a rendered-PCM capture sampler is already running");
    const cueProcessorId = acknowledgement?.processorId;
    const nodeIdentity = acknowledgement?.nodeIdentity;
    const cueTrace = window.__tkrMobileOutputRecords?.find((record) => record.direction === "out"
      && record.kind === "play" && record.voice === acknowledgement?.voice
      && record.processorId === cueProcessorId && record.nodeIdentity === nodeIdentity);
    const acknowledgementTrace = window.__tkrMobileOutputRecords?.find((record) => record.direction === "in"
      && record.kind === acknowledgement?.kind && record.voice === acknowledgement?.voice
      && record.requestOrder === acknowledgement?.requestOrder && record.processorId === cueProcessorId
      && record.nodeIdentity === nodeIdentity);
    if (acknowledgement?.kind !== "tkr.proof.play-ack" || !Number.isInteger(acknowledgement.requestOrder)
      || !Number.isInteger(cueProcessorId) || typeof nodeIdentity !== "string"
      || cueTrace === undefined || acknowledgementTrace === undefined) {
      throw new Error(`selected fixture cue acknowledgement does not match its worklet play trace: ${JSON.stringify({ acknowledgement, cueTrace, acknowledgementTrace })}`);
    }
    const outputTap = window.__tkrMobileOutputTaps?.get(nodeIdentity);
    if (outputTap == null || outputTap.processorId !== cueProcessorId || outputTap.nodeIdentity !== nodeIdentity
      || outputTap.connectedToDestination !== true || !Number.isInteger(outputTap.connectionGeneration)) {
      throw new Error(`selected cue processor has no currently connected output tap: ${JSON.stringify({ cueProcessorId, nodeIdentity, outputTapProcessorIds: window.__tkrMobileOutputTapProcessorIds })}`);
    }
    const { meter, analyser, context } = outputTap;
    if (typeof meter !== "function") throw new Error("mobile rendered-PCM meter was not attached to the acknowledged worklet");
    if (!Number.isInteger(analyser?.fftSize) || analyser.fftSize <= 0
      || !Number.isFinite(context?.sampleRate) || context.sampleRate <= 0) {
      throw new Error("mobile rendered-PCM analyser window could not be identified");
    }
    const audioClockBaseline = context.currentTime;
    const audioClockBaselineAtEpochMs = Date.now();
    const connectionGeneration = outputTap.connectionGeneration;
    const sampler = {
      samples: [],
      nextSampleIndex: 0,
      bufferDurationMs: analyser.fftSize / context.sampleRate * 1_000,
      sampleRate: context.sampleRate,
      fftSize: analyser.fftSize,
      cueProcessorId,
      cueNodeIdentity: nodeIdentity,
      outputTapProcessorIds: [...window.__tkrMobileOutputTapProcessorIds],
      cueProcessorTapped: true,
      connectionGeneration,
      audioClockBaseline,
      audioClockBaselineAtEpochMs,
      error: null,
      timer: null,
      sample: null,
    };
    sampler.sample = () => {
      try {
        const atEpochMs = Date.now();
        const peak = meter();
        const currentTime = context.currentTime;
        const entry = {
          atEpochMs,
          peak,
          contextState: context.state,
          currentTime,
          outputConnectedToDestination: outputTap.connectedToDestination === true,
          connectionGeneration: outputTap.connectionGeneration,
        };
        if (sampler.samples.length < 256) sampler.samples.push(entry);
        else {
          sampler.samples[sampler.nextSampleIndex] = entry;
          sampler.nextSampleIndex = (sampler.nextSampleIndex + 1) % 256;
        }
      } catch (error) {
        sampler.error = String(error);
        clearInterval(sampler.timer);
      }
    };
    window.__tkrMobileRenderedPcmSampler = sampler;
    sampler.sample();
    sampler.timer = setInterval(sampler.sample, 20);
  }, selectedCueAcknowledgement);
}

async function stopRenderedPcmSampler(page) {
  return page.evaluate(() => {
    const sampler = window.__tkrMobileRenderedPcmSampler;
    if (sampler === undefined) return null;
    clearInterval(sampler.timer);
    sampler.sample();
    window.__tkrMobileRenderedPcmSampler = undefined;
    const samples = sampler.samples.length < 256
      ? sampler.samples.slice()
      : [...sampler.samples.slice(sampler.nextSampleIndex), ...sampler.samples.slice(0, sampler.nextSampleIndex)];
    return {
      samples,
      bufferDurationMs: sampler.bufferDurationMs,
      sampleRate: sampler.sampleRate,
      fftSize: sampler.fftSize,
      cueProcessorId: sampler.cueProcessorId,
      cueNodeIdentity: sampler.cueNodeIdentity,
      outputTapProcessorIds: sampler.outputTapProcessorIds,
      cueProcessorTapped: sampler.cueProcessorTapped,
      connectionGeneration: sampler.connectionGeneration,
      audioClockBaseline: sampler.audioClockBaseline,
      audioClockBaselineAtEpochMs: sampler.audioClockBaselineAtEpochMs,
    };
  });
}

function summarizeRenderedCaptureWindow(capture, sampler) {
  const start = capture.startedAtEpochMs;
  const end = start + capture.durationMs;
  const windowSamples = (sampler?.samples ?? []).filter(({ atEpochMs }) => atEpochMs >= start && atEpochMs <= end);
  const bufferDurationMs = sampler?.bufferDurationMs ?? Number.POSITIVE_INFINITY;
  const audioClockBaseline = sampler?.audioClockBaseline ?? Number.NaN;
  const audioClockBaselineAtEpochMs = sampler?.audioClockBaselineAtEpochMs ?? Number.NaN;
  const bufferDurationSeconds = bufferDurationMs / 1_000;
  const hasPostMarkClockBaseline = Number.isFinite(audioClockBaseline)
    && Number.isFinite(audioClockBaselineAtEpochMs) && audioClockBaselineAtEpochMs >= start;
  const cueProcessorId = sampler?.cueProcessorId ?? null;
  const cueNodeIdentity = sampler?.cueNodeIdentity ?? null;
  const outputTapProcessorIds = sampler?.outputTapProcessorIds ?? [];
  const cueProcessorTapped = sampler?.cueProcessorTapped === true;
  const connectionGeneration = sampler?.connectionGeneration ?? null;
  const completeSamples = windowSamples.filter(({ atEpochMs, contextState, currentTime, outputConnectedToDestination, connectionGeneration: sampleGeneration }) => cueProcessorTapped
    && Number.isInteger(connectionGeneration) && outputConnectedToDestination === true
    && sampleGeneration === connectionGeneration && hasPostMarkClockBaseline
    && Number.isFinite(currentTime) && atEpochMs >= audioClockBaselineAtEpochMs
    && atEpochMs >= start + bufferDurationMs && currentTime >= audioClockBaseline + bufferDurationSeconds
    && contextState === "running");
  const first = completeSamples[0];
  const last = completeSamples.at(-1);
  const wallElapsedMs = first === undefined || last === undefined ? 0 : last.atEpochMs - first.atEpochMs;
  const contextElapsedMs = first === undefined || last === undefined ? 0 : (last.currentTime - first.currentTime) * 1_000;
  const audioClockProgressMs = last === undefined ? 0 : (last.currentTime - audioClockBaseline) * 1_000;
  const contextClockValid = cueProcessorTapped && completeSamples.length >= 2 && audioClockProgressMs >= bufferDurationMs
    && contextElapsedMs >= bufferDurationMs
    && Math.abs(contextElapsedMs - wallElapsedMs) <= Math.max(100, wallElapsedMs * 0.2);
  return {
    windowGeneration: capture.windowGeneration,
    startedAtEpochMs: start,
    endedAtEpochMs: end,
    peak: completeSamples.length === 0 ? null : completeSamples.reduce((peak, sample) => Math.max(peak, sample.peak), 0),
    analyserSampleRate: sampler?.sampleRate ?? null,
    analyserFftSize: sampler?.fftSize ?? null,
    bufferDurationMs,
    audioClockBaseline,
    audioClockBaselineAtEpochMs,
    audioClockProgressMs,
    cueProcessorId,
    cueNodeIdentity,
    connectionGeneration,
    outputTapProcessorIds,
    cueProcessorTapped,
    sampleCount: contextClockValid ? completeSamples.length : 0,
    windowSampleCount: windowSamples.length,
    contextClock: { valid: contextClockValid, wallElapsedMs, contextElapsedMs, audioClockProgressMs },
    contextStates: [...new Set(windowSamples.map((sample) => sample.contextState))],
    samples: windowSamples,
    samplerError: sampler?.error ?? null,
  };
}


export function hasAlignedRenderedCapture(nativeAudio) {
  const selected = nativeAudio.selectedPositiveWindow;
  const sameAttempt = nativeAudio.positiveWindows?.find((entry) => entry.attempt === selected?.attempt
    && entry.windowGeneration === selected?.windowGeneration);
  const worklet = nativeAudio.workletOutputWindows?.find((entry) => entry.attempt === selected?.attempt
    && entry.windowGeneration === selected?.windowGeneration);
  const mutedRoute = nativeAudio.mutedOutputRoute;
  return sameAttempt !== undefined
    && sameAttempt.capture === nativeAudio.capture
    && sameAttempt.capture.windowGeneration === selected.windowGeneration
    && worklet?.windowGeneration === selected.windowGeneration
    && worklet?.valid === true
    && worklet?.nodeIdentity === nativeAudio.cuePlayAcknowledgement?.nodeIdentity
    && worklet?.peak > 0.0001
    && worklet?.nonzeroQuanta > 0
    && worklet?.frames >= worklet.expectedFrames * 0.85
    && sameAttempt.capture.nonzeroSamples > 0
    && mutedRoute?.nodeIdentity === sameAttempt.rendered?.cueNodeIdentity
    && mutedRoute.connectedToDestination === true
    && mutedRoute.connectionGeneration === sameAttempt.rendered?.connectionGeneration;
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
      workletLoads: window.__tkrWasmProvenance?.workletLoads ?? null,
      processors: window.__tkrMobileWorkletProcessors ?? null,
      audioNodeAttempts: window.__tkrMobileAudioNodeAttempts ?? null,
      outputGateCount: window.__tkrMobileOutputGates?.length ?? null,
      records: window.__tkrMobileOutputRecords ?? null,
    })).catch((diagnosticError) => ({ diagnosticError: String(diagnosticError) }));
    throw new Error(`fixture MIDI cue was not held before native capture: ${String(error)}; cue diagnostic=${JSON.stringify(diagnostic)}`);
  }
  const releasedCueVoice = await page.evaluate(() => {
    if (typeof window.__tkrMobileReleaseFixtureCue !== "function") throw new Error("fixture MIDI cue release hook is missing");
    const voice = window.__tkrMobilePendingCueVoice;
    if (voice === null) throw new Error("fixture MIDI cue voice is missing");
    window.__tkrMobileReleaseFixtureCue();
    return voice;
  });
  await page.waitForFunction((voice) => {
    const acknowledgement = window.__tkrMobileFixtureCuePlayAcknowledgement;
    return acknowledgement?.voice === voice && Number.isFinite(acknowledgement.atEpochMs);
  }, releasedCueVoice, { timeout: 10_000 });
  const cuePlayAcknowledgement = await page.evaluate(() => window.__tkrMobileFixtureCuePlayAcknowledgement);
  if (cuePlayAcknowledgement.kind !== "tkr.proof.play-ack" || cuePlayAcknowledgement.voice !== releasedCueVoice
    || !Number.isInteger(cuePlayAcknowledgement.processorId) || typeof cuePlayAcknowledgement.nodeIdentity !== "string"
    || !Number.isInteger(cuePlayAcknowledgement.requestOrder) || !Number.isFinite(cuePlayAcknowledgement.atEpochMs)) {
    throw new Error(`fixture cue play acknowledgement did not identify the selected processor and released voice: ${JSON.stringify(cuePlayAcknowledgement)}`);
  }
  const positiveWindows = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const previousWindow = captureReport(runAdb);
    if (previousWindow?.status !== "recording" || !Number.isInteger(previousWindow.windowGeneration)) {
      throw new Error(`cannot prepare selected worklet for native SF3 capture: ${JSON.stringify(previousWindow)}`);
    }
    const expectedGeneration = previousWindow.windowGeneration + 1;
    let sampler = null;
    let generationActive = false;
    let generationStarted;
    let generationStopped;
    let windowInfo;
    try {
      generationStarted = await markWorkletCaptureGeneration(page, cuePlayAcknowledgement, expectedGeneration, true);
      generationActive = true;
      windowInfo = await markAudioCaptureWindow(runAdb, `isolated SF3 cue capture window ${attempt + 1}`);
      if (windowInfo.windowGeneration !== expectedGeneration) {
        throw new Error(`native SF3 capture generation changed while preparing selected worklet: ${JSON.stringify({ expectedGeneration, windowInfo, previousWindow })}`);
      }
      if (generationStarted.acknowledgedAtEpochMs > windowInfo.startedAtEpochMs) {
        throw new Error(`selected worklet generation was not active when native capture started: ${JSON.stringify({ generationStarted, windowInfo })}`);
      }
      if (windowInfo.startedAtEpochMs < cuePlayAcknowledgement.atEpochMs) {
        throw new Error(`native SF3 capture window started before the selected worklet acknowledged play: ${JSON.stringify({ windowInfo, cuePlayAcknowledgement })}`);
      }
      await startRenderedPcmSampler(page, cuePlayAcknowledgement);
      const capture = await waitForCaptureReport(runAdb, (report) => report.status === "recording"
        && report.windowGeneration === windowInfo.windowGeneration && report.durationMs >= 1_000,
      `measuring isolated SF3 cue PCM window ${attempt + 1}`, 20_000);
      generationStopped = await markWorkletCaptureGeneration(page, cuePlayAcknowledgement, windowInfo.windowGeneration, false);
      generationActive = false;
      sampler = await stopRenderedPcmSampler(page);
      const rendered = summarizeRenderedCaptureWindow(capture, sampler);
      positiveWindows.push({
        attempt: attempt + 1,
        windowGeneration: windowInfo.windowGeneration,
        capture,
        rendered,
        workletGenerationMarkers: { started: generationStarted, stopped: generationStopped },
      });
    } finally {
      if (generationActive) await markWorkletCaptureGeneration(page, cuePlayAcknowledgement, expectedGeneration, false).catch(() => null);
      if (sampler === null) await stopRenderedPcmSampler(page).catch(() => null);
    }
  }
  const pairedWindows = positiveWindows.filter((entry) => entry.capture.nonzeroSamples > 0
    && entry.rendered.peak > 0.0001 && entry.rendered.sampleCount > 0 && entry.rendered.contextClock.valid);
  const candidates = pairedWindows.length > 0 ? pairedWindows : positiveWindows;
  const selectedPositiveWindow = candidates.reduce((best, entry) => entry.capture.nonzeroSamples > best.capture.nonzeroSamples
    || (entry.capture.nonzeroSamples === best.capture.nonzeroSamples && entry.rendered.peak > best.rendered.peak)
    ? entry : best);
  const positiveCapture = selectedPositiveWindow.capture;
  const renderedPeak = selectedPositiveWindow.rendered.peak;
  const gateCount = await page.evaluate(() => {
    const gates = window.__tkrMobileOutputGates;
    if (!Array.isArray(gates) || gates.length === 0) throw new Error("mobile output gain gate was not connected to the production PCM worklet");
    for (const gate of gates) gate.gain.setValueAtTime(0, gate.context.currentTime);
    return gates.length;
  });
  const mutedWindow = await markAudioCaptureWindow(runAdb, "muted SF3 cue negative control");
  let mutedControlCapture;
  let mutedRouteState;
  try {
    mutedControlCapture = await waitForCaptureReport(runAdb, (report) => report.status === "recording"
      && report.windowGeneration === mutedWindow.windowGeneration && report.durationMs >= 1_000,
    "measuring muted SF3 cue output", 20_000);
    mutedRouteState = await page.evaluate((nodeIdentity) => {
      const tap = window.__tkrMobileOutputTaps?.get(nodeIdentity);
      return {
        processorId: tap?.processorId ?? null,
        nodeIdentity: tap?.nodeIdentity ?? null,
        connectedToDestination: tap?.connectedToDestination === true,
        connectionGeneration: tap?.connectionGeneration ?? null,
      };
    }, cuePlayAcknowledgement.nodeIdentity);
  } finally {
    await page.evaluate(() => {
      for (const gate of window.__tkrMobileOutputGates ?? []) gate.gain.setValueAtTime(1, gate.context.currentTime);
    });
  }
  if (mutedRouteState.nodeIdentity !== selectedPositiveWindow.rendered.cueNodeIdentity
    || mutedRouteState.connectedToDestination !== true
    || mutedRouteState.connectionGeneration !== selectedPositiveWindow.rendered.connectionGeneration) {
    throw new Error(`selected cue output route disconnected or changed generation during muted control: ${JSON.stringify({
      selectedNodeIdentity: selectedPositiveWindow.rendered.cueNodeIdentity,
      mutedRouteState,
      connectionGeneration: selectedPositiveWindow.rendered.connectionGeneration,
    })}`);
  }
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
    selectedPositiveWindow: {
      attempt: selectedPositiveWindow.attempt,
      windowGeneration: selectedPositiveWindow.windowGeneration,
    },
    positiveWindows,
    cuePlayAcknowledgement,
    renderedCuePeak: renderedPeak,
    renderedCueWindowGeneration: selectedPositiveWindow.rendered.windowGeneration,
    mutedControlCapture,
    mutedOutputRoute: mutedRouteState,
    outputGateCount: gateCount,
    sameSession: { before, after, boardEntry: board },
    rawPcmPersisted: false,
  };
}
