// Exercises the proof-instrumented runner-web sender exactly as the proof APK bundles it: the real built audio sink and
// host decoder, transformed by mobileHostAudioProofPlugin, posting real `prepared` envelopes to a worklet wrapped by the
// real proof observer. Two decoder promises resolve out of order; the receiving worklet must see each request ID on its
// own voice, and swapped or wrong-live-context results must reach it without any request identity (#3673).
import { deepEqual, equal, notEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { mobileHostAudioProofPlugin } from "../host-audio-proof-instrumentation.mjs";
import { installMobileWasmProvenance } from "../native-audio-proof.mjs";
import { observeWorkletAudio } from "../worklet-proof-observer.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const runnerWebDist = resolve(root, "packages/runner-web/dist");
const fixtureDir = resolve(root, "tools/browser/fixtures/host-audio");
const FRAMES = 24_000; // 30 ticks at 48 kHz: the fixtures' header-derived length.

let bundledSender;
async function instrumentedSenderBundle() {
  bundledSender ??= build({
    stdin: {
      contents: `import { connectSinkToGraph } from ${JSON.stringify(resolve(runnerWebDist, "audio-sink.js"))};
import { decodeHostAudio, isHostDecodedAudio } from ${JSON.stringify(resolve(runnerWebDist, "host-audio.js"))};
globalThis.__senderUnderTest = { connectSinkToGraph, decodeHostAudio, isHostDecodedAudio };`,
      resolveDir: root,
      loader: "js",
    },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    write: false,
    logLevel: "silent",
    plugins: [mobileHostAudioProofPlugin()],
  }).then((result) => result.outputFiles[0].text);
  return bundledSender;
}

/** A page whose AudioContext/AudioWorkletNode are fakes feeding real observer-wrapped worklet processors. */
async function proofPage() {
  const registrations = new Map();
  const worklet = { currentFrame: 0, sampleRate: 48_000, Float32Array, registerProcessor: (name, P) => registrations.set(name, P) };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, worklet);
  class NativeProcessor {
    constructor() {
      this.sink = { currentBank: null, currentBankBytes: null };
      this.port = { sent: [], onmessage() {}, postMessage(message) { this.sent.push(message); } };
    }
    process() { return true; }
  }
  worklet.registerProcessor("tkr-pcm-processor", NativeProcessor);
  worklet.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const WorkletProcessor = registrations.get("tkr-pcm-processor");
  const processors = [];
  const probe = new (registrations.get("tkr-wasm-source-probe"))();

  class NativeAudioContext {
    constructor() {
      this.destination = {};
      this.state = "running";
      this.currentTime = 0;
      this.sampleRate = 48_000;
      this.pendingDecodes = [];
      this.audioWorklet = { addModule: async () => {} };
    }
    decodeAudioData(input) {
      const bytes = new Uint8Array(input.slice(0));
      return new Promise((resolve) => this.pendingDecodes.push({ bytes, resolve }));
    }
    addEventListener() {}
    createGain() { return { gain: { value: 0, setValueAtTime() {} }, connect() {}, disconnect() {} }; }
    createAnalyser() { return { fftSize: 0, getFloatTimeDomainData(samples) { samples.fill(0); }, connect() {} }; }
  }
  class NativeOfflineAudioContext {
    decodeAudioData() { throw new Error("these fixtures decode on the live context"); }
  }
  class NativeAudioWorkletNode {
    constructor(context, name) {
      this.context = context;
      const processor = name === "tkr-pcm-processor" ? new WorkletProcessor() : null;
      if (processor !== null) processors.push(processor);
      this.processor = processor;
      const listeners = [];
      this.port = {
        onmessage: null,
        addEventListener: (type, listener) => { if (type === "message") listeners.push(listener); },
        postMessage: (data) => processor?.port.onmessage({ data }),
        start() {},
        dispatch: (data) => { for (const listener of listeners) listener({ data }); },
      };
    }
    connect(destination) { return destination; }
    disconnect() {}
  }

  const initScripts = [];
  await installMobileWasmProvenance({
    context: () => ({ addInitScript: (...args) => initScripts.push(args), on() {}, off() {} }),
    url: () => "https://localhost/",
    reload: async () => {},
  }, { apkPair: {}, apkSha256: "artifact", expectedBankSha256: "0".repeat(64), expectedMidiSha256: "1".repeat(64),
    expectedMidiAsset: "Media/test.mid" });
  // In a browser `window === globalThis`; the built sender reads globalThis and the init scripts write window.
  const page = { AudioContext: NativeAudioContext, OfflineAudioContext: NativeOfflineAudioContext,
    AudioWorkletNode: NativeAudioWorkletNode, crypto: webcrypto, Uint8Array, ArrayBuffer, Float32Array, Promise,
    console: { warn() {}, log() {}, error() {}, info() {}, group() {}, groupEnd() {}, groupCollapsed() {}, debug() {}, trace() {} },
    Date, TextDecoder, TextEncoder, DataView, Math, setTimeout, clearTimeout, queueMicrotask };
  page.window = page;
  page.globalThis = page;
  runInNewContext(`(${initScripts[1][0].toString()})()`, page);
  runInNewContext(`(${initScripts[2][0].toString()})("media/test.mid")`, page);
  runInNewContext(await instrumentedSenderBundle(), page);
  return { page, processors, probe, sender: page.__senderUnderTest };
}

const sinkStub = { handle() {}, notifyWorkletReady() {}, notifyWorkletFailure() {}, notifyEnded() {}, notifyDecoderFailure() {} };

function fixtureLoad(voice, file) {
  return { kind: "load", voice, asset: `Media/${file}`, track: "music", loop: true,
    data: new Uint8Array(readFileSync(resolve(fixtureDir, file))) };
}

function decodedBuffer(level) {
  const channel = new Float32Array(FRAMES).fill(level);
  return { numberOfChannels: 2, sampleRate: 48_000, length: FRAMES, getChannelData: () => channel };
}

/** Copy page/worklet-realm data into this realm for structural comparison. */
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** The prepared events the receiving worklet observer recorded on the selected node, read through its probe port. */
function workletPreparedEvents(probe, processor) {
  probe.port.sent.length = 0;
  probe.port.onmessage({ data: "audio-events" });
  const events = probe.port.sent.find((message) => message.kind === "audio-events").events;
  return plain(events.filter((event) => event.kind === "prepared" && event.nodeIdentity === processor.nodeIdentityForTest));
}

async function sendTwoLoads(adapterFor) {
  const { page, processors, probe, sender } = await proofPage();
  const selected = new page.AudioContext();
  const other = new page.AudioContext();
  const adapter = adapterFor({ selected, other, sender });
  const graph = await sender.connectSinkToGraph(selected, sinkStub, { workletUrl: "worklet.js", hostAudio: adapter });
  graph.send(fixtureLoad(11, "host-vorbis.ogg"));
  graph.send(fixtureLoad(12, "host-pcm24.wav"));
  await flush();
  processors[0].nodeIdentityForTest = graph.node.__tkrMobileProofNodeIdentity;
  return { page, processors, probe, selected, other };
}

test("the instrumented bundled sender carries each out-of-order decode's request ID to its own worklet voice", async () => {
  const { page, processors, probe, selected } = await sendTwoLoads(({ sender }) => ({
    isCandidate: sender.isHostDecodedAudio, decode: sender.decodeHostAudio,
  }));
  equal(processors.length, 1);
  equal(selected.pendingDecodes.length, 2, "both real decoder calls reached the selected live context");
  // Resolve the second request first.
  selected.pendingDecodes[1].resolve(decodedBuffer(0.5));
  await flush();
  selected.pendingDecodes[0].resolve(decodedBuffer(0.25));
  await flush();
  await Promise.all(page.__tkrMobileHostAudioDecodeTasks);
  deepEqual(plain(page.__tkrMobileHostAudioProofFailures), []);
  const inputs = plain(page.__tkrMobileHostAudioDecodeInputs).sort((a, b) => a.voice - b.voice);
  deepEqual(inputs.map(({ voice, asset, requestId, resultRequestId }) => ({ voice, asset, same: requestId === resultRequestId })), [
    { voice: 11, asset: "media/host-vorbis.ogg", same: true },
    { voice: 12, asset: "media/host-pcm24.wav", same: true },
  ]);
  notEqual(inputs[0].requestId, inputs[1].requestId);
  const prepared = workletPreparedEvents(probe, processors[0]);
  deepEqual(prepared.map(({ voice, asset, requestId, periodFrames }) => ({ voice, asset, requestId, periodFrames })), [
    { voice: 12, asset: "media/host-pcm24.wav", requestId: inputs[1].requestId, periodFrames: FRAMES },
    { voice: 11, asset: "media/host-vorbis.ogg", requestId: inputs[0].requestId, periodFrames: FRAMES },
  ], "the receiving worklet observes each request ID on the voice whose input was decoded, in resolution order");
});

test("the instrumented bundled sender delivers swapped decoder results to the worklet without request identity", async () => {
  const { page, processors, probe, selected } = await sendTwoLoads(({ sender }) => {
    const pending = [];
    return {
      isCandidate: sender.isHostDecodedAudio,
      // A faulty adapter that answers each load with the other load's real decode result.
      decode: (context, bytes, asset) => {
        pending.push(sender.decodeHostAudio(context, bytes, asset));
        const index = pending.length - 1;
        return new Promise((resolve, reject) => setImmediate(() => pending[index ^ 1].then(resolve, reject)));
      },
    };
  });
  selected.pendingDecodes[1].resolve(decodedBuffer(0.5));
  selected.pendingDecodes[0].resolve(decodedBuffer(0.25));
  await flush();
  equal(page.__tkrMobileHostAudioProofFailures.length, 2, "both swapped results are rejected at the prepared seam");
  const prepared = workletPreparedEvents(probe, processors[0]);
  equal(prepared.length, 2);
  deepEqual(prepared.map((event) => event.requestId), [null, null]);
});

test("the instrumented bundled sender gives a decode on the wrong live AudioContext no request identity", async () => {
  const { page, processors, probe, other } = await sendTwoLoads(({ other, sender }) => ({
    isCandidate: sender.isHostDecodedAudio,
    decode: (_context, bytes, asset) => sender.decodeHostAudio(other, bytes, asset),
  }));
  equal(other.pendingDecodes.length, 2, "both decodes ran on the other live context");
  other.pendingDecodes[1].resolve(decodedBuffer(0.5));
  other.pendingDecodes[0].resolve(decodedBuffer(0.25));
  await flush();
  await Promise.all(page.__tkrMobileHostAudioDecodeTasks);
  equal(page.__tkrMobileHostAudioDecodeInputs.length, 0, "no wrong-context decoder input is recorded for a request");
  equal(page.__tkrMobileHostAudioProofFailures.length, 2);
  deepEqual(workletPreparedEvents(probe, processors[0]).map((event) => event.requestId), [null, null]);
});
