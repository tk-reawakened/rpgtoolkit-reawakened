// Real AudioWorklet probe, used by desktop CSP and browser player tests.
import { CuePlayer } from "@tk-reawakened/synth";
import { connectSinkToGraph, PcmSink } from "../src/audio-sink.ts";

export const waitMessage = (port, kind, timeoutMs = 5000, accept = () => true) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    port.removeEventListener("message", handler);
    reject(new Error(`worklet did not report ${kind}`));
  }, timeoutMs);
  const handler = (event) => {
    if (event.data.kind !== kind || !accept(event.data)) return;
    clearTimeout(timer);
    port.removeEventListener("message", handler);
    resolve(event.data);
  };
  port.addEventListener("message", handler);
  port.start();
});
const defaultMeterTimers = {
  now: () => performance.now(),
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (timer) => clearTimeout(timer),
};

function waitForMeasurement(port, timeoutMs, expectedFrames, timers = defaultMeterTimers) {
  return new Promise((resolve, reject) => {
    const absoluteDeadline = timers.now() + timeoutMs * 3;
    let inactivityDeadline = timers.now() + timeoutMs;
    let lastProgressFrames = 0;
    let timer = null;
    const removeListener = () => port.removeEventListener("message", handler);
    const fail = (error) => {
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
      removeListener();
      error.lastProgressFrames = lastProgressFrames;
      reject(error);
    };
    const timeout = () => fail(new Error("worklet did not report measured"));
    const scheduleTimeout = () => {
      if (timer !== null) timers.clearTimeout(timer);
      const remainingMs = Math.min(absoluteDeadline, inactivityDeadline) - timers.now();
      if (remainingMs <= 0) {
        timeout();
        return;
      }
      timer = timers.setTimeout(() => {
        timer = null;
        const now = timers.now();
        if (now >= absoluteDeadline || now >= inactivityDeadline) {
          timeout();
          return;
        }
        scheduleTimeout();
      }, Math.ceil(remainingMs));
    };
    const resetInactivityDeadline = () => {
      inactivityDeadline = timers.now() + timeoutMs;
      scheduleTimeout();
    };
    const handler = (event) => {
      const now = timers.now();
      if (now >= absoluteDeadline || now >= inactivityDeadline) {
        timeout();
        return;
      }
      if (event.data.kind === "measurement-progress") {
        const frames = event.data.frames;
        if (Number.isSafeInteger(frames) && frames > lastProgressFrames && frames <= expectedFrames) {
          lastProgressFrames = frames;
          resetInactivityDeadline();
        }
        return;
      }
      if (event.data.kind !== "measured") return;
      if (!Number.isSafeInteger(event.data.frames) || event.data.frames !== expectedFrames) {
        fail(new Error(`worklet reported incomplete capture: ${event.data.frames} of ${expectedFrames} frames`));
        return;
      }
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
      removeListener();
      resolve(event.data);
    };
    scheduleTimeout();
    port.addEventListener("message", handler);
    port.start();
  });
}

export async function measureCapture(meter, frames = 24000, control = null, timeoutMsOverride = null, timers = defaultMeterTimers) {
  const context = meter.context;
  const sampleRate = Number(context?.sampleRate);
  const renderedMs = Number.isFinite(frames) && Number.isFinite(sampleRate) && sampleRate > 0
    ? frames / sampleRate * 1000 * 3
    : 5000;
  const timeoutMs = timeoutMsOverride ?? Math.max(5000, Math.ceil(Number.isFinite(renderedMs) ? renderedMs : 5000));
  const result = waitForMeasurement(meter.port, timeoutMs, frames, timers);
  const firstWindowFrames = Math.min(frames, 24_000);
  meter.port.postMessage({
    kind: control === null ? "measure" : "measure-control",
    frames,
    firstWindowFrames,
    ...(control === null ? {} : { control }),
  });
  try {
    return await result;
  } catch (error) {
    throw new Error(`worklet meter capture failed: ${JSON.stringify({
      frames,
      firstWindowFrames,
      sampleRate: context?.sampleRate ?? null,
      state: context?.state ?? null,
      currentTime: context?.currentTime ?? null,
      timeoutMs,
      meterFramesProcessed: error?.lastProgressFrames ?? 0,
    })}`, { cause: error });
  }
}


async function measure(meter, frames = 24000) {
  return (await measureCapture(meter, frames)).energy;
}

async function readDecoderSource(port) {
  const result = waitMessage(port, "source");
  port.postMessage({ kind: "source" });
  return (await result).stack;
}

async function setup(url) {
  const context = new AudioContext();
  await context.audioWorklet.addModule(url);
  const control = new AudioWorkletNode(context, "decoder-probe-control");
  const processor = new AudioWorkletNode(context, "tkr-pcm-processor", { outputChannelCount: [2] });
  const meter = new AudioWorkletNode(context, "decoder-probe-meter");
  processor.connect(meter).connect(context.destination);
  control.connect(context.destination);
  await context.resume();
  const pending = waitMessage(control.port, "pending");
  control.port.postMessage({ kind: "pending" });
  await pending;
  return { context, control, processor, meter };
}


export async function probeWorkletDecoder(url) {
  const bank = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf3")).arrayBuffer());
  const midi = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid")).arrayBuffer());
  const session = await setup(url);
  const { context, control, processor, meter } = session;
  try {
    const send = (message) => processor.port.postMessage({ kind: "message", message });
    const events = [];
    processor.port.addEventListener("message", ({ data }) => {
      if (["ready", "ended", "error", "bank.accepted", "decoder.error"].includes(data.kind)) events.push(data);
    });
    const ready = waitMessage(processor.port, "ready");
    send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "test", sha256: null }, bankBytes: bank, bankSha: "test" });
    send({ kind: "load", voice: 1, track: "music", asset: "media/test.mid", data: midi });
    send({ kind: "play", voice: 1, cue: 1, loop: true, volume: 100, positionTicks: 0 });
    const before = await measure(meter);
    const released = waitMessage(control.port, "released");
    control.port.postMessage({ kind: "resolve-held" });
    await released;
    // Force the measurement window to elapse after the release ack but before the decoder finishes.
    const during = await measure(meter);
    control.port.postMessage({ kind: "finish" });
    const voiceReady = await ready;
    if (voiceReady.lengthTicks !== 120) throw new Error(`unexpected MIDI fixture length: ${voiceReady.lengthTicks}`);
    // Cover a complete loop, including the fixture's silent tail, regardless of measurement phase.
    const after = await measure(meter, Math.ceil(context.sampleRate * voiceReady.lengthTicks / 60) + 128);
    const compressedWindows = [await measure(meter), await measure(meter), await measure(meter)];
    // Compare controls in the same graph without turning a failed compressed-bank assertion green.
    send({ kind: "stop", voice: 1 });
    const wav = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/pcm16-mono-8000.wav")).arrayBuffer());
    send({ kind: "load", voice: 2, track: "sfx", asset: "media/test.wav", data: wav });
    send({ kind: "play", voice: 2, cue: 2, loop: true, volume: 100, positionTicks: 0 });
    const pcm = [await measure(meter), await measure(meter), await measure(meter)];
    send({ kind: "stop", voice: 2 });
    const plain = new Uint8Array(await (await fetch("/media/soundfonts/TK-16.sf2")).arrayBuffer());
    const accepted = waitMessage(processor.port, "bank.accepted");
    send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "plain", sha256: null }, bankBytes: plain, bankSha: "plain" });
    await accepted;
    const plainReady = waitMessage(processor.port, "ready");
    send({ kind: "load", voice: 3, track: "music", asset: "media/test.mid", data: midi });
    await plainReady;
    send({ kind: "play", voice: 3, cue: 3, loop: true, volume: 100, positionTicks: 0 });
    const plainMidi = [await measure(meter), await measure(meter), await measure(meter)];
    const decoderSource = await readDecoderSource(control.port);
    return { before, during, after, compressedWindows, pcm, plainMidi, events, decoderSource, sampleRate: context.sampleRate, state: context.state, currentTime: context.currentTime };
  } finally {
    await context.close();
  }
}

export async function probeWorkletFailure(url) {
  const { context, control, processor, meter } = await setup(url);
  try {
    const plainBank = new Uint8Array(await (await fetch("/media/soundfonts/TK-16.sf2")).arrayBuffer());
    const accepted = waitMessage(processor.port, "bank.accepted");
    processor.port.postMessage({ kind: "message", message: { kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "plain", sha256: null }, bankBytes: plainBank, bankSha: "plain" } });
    await accepted;
    const failure = waitMessage(processor.port, "decoder.error");
    const bank = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf3")).arrayBuffer());
    processor.port.postMessage({ kind: "message", message: { kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "test", sha256: null }, bankBytes: bank, bankSha: "test" } });
    control.port.postMessage({ kind: "reject" });
    const error = await failure;
    const wav = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/pcm16-mono-8000.wav")).arrayBuffer());
    const send = (message) => processor.port.postMessage({ kind: "message", message });
    send({ kind: "load", voice: 2, track: "sfx", asset: "media/test.wav", data: wav });
    send({ kind: "play", voice: 2, cue: 2, loop: false, volume: 100, positionTicks: 0 });
    const pcmEnergy = await measure(meter);
    const midi = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid")).arrayBuffer());
    send({ kind: "load", voice: 3, track: "music", asset: "media/test.mid", data: midi });
    send({ kind: "play", voice: 3, cue: 3, loop: false, volume: 100, positionTicks: 0 });
    const plainEnergy = await measure(meter);
    return { ...error, pcmEnergy, plainEnergy };
  } finally {
    await context.close();
  }
}

/** The real cue player must not receive ready before the actual worklet can open its bank. */
export async function probeCueReadiness(url) {
  const bank = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf3")).arrayBuffer());
  const midi = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid")).arrayBuffer());
  const { context, control, meter } = await setup(url);
  let graph;
  try {
    let player;
    let readyCount = 0;
    let resolveReady;
    const bothReady = new Promise((resolve) => { resolveReady = resolve; });
    const sink = new PcmSink({
      outputRateHz: context.sampleRate,
      readAsset: () => midi,
      readBank: () => bank,
      onEvent(event) {
        if (event.kind === "ready") {
          queueMicrotask(() => {
            player.ready(event.voice, event.lengthTicks);
            if (++readyCount === 2) resolveReady();
          });
        }
      },
    });
    graph = await connectSinkToGraph(context, sink, { workletUrl: url });
    player = new CuePlayer({
      send: (message) => graph.send(message),
      readAsset: () => midi,
      bankLayers: { player: null, runner: null, bundled: { source: "bundled", id: "test", sha256: null } },
    });
    const cue = (cueId, kind, track, loop) => ({
      cueId, tick: 0, kind, track, voice: 0, asset: kind === "soundfont.set" ? null : "media/test.mid",
      loop, flags: null, positionTicks: 0, volume: 100, targetVolume: null, durationTicks: null,
    });
    player.advance([cue(1, "soundfont.set", null, null), cue(2, "media.play", "music", true), cue(3, "media.play", "sfx", false)]);
    await measure(meter);
    const early = sink.scheduled.length;
    player.reach(30);
    const released = waitMessage(control.port, "released");
    control.port.postMessage({ kind: "resolve" });
    await released;
    await Promise.race([bothReady, new Promise((_, reject) => setTimeout(() => reject(new Error("cue readiness timed out")), 5000))]);
    return { early, scheduled: sink.scheduled };
  } finally {
    graph?.disconnect();
    await context.close();
  }
}

/** A rejected compressed swap retains the old bank in both the graph and its host mirror. */
export async function probeGraphFallback(url) {
  const plain = new Uint8Array(await (await fetch("/media/soundfonts/TK-16.sf2")).arrayBuffer());
  const compressed = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf3")).arrayBuffer());
  const midi = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid")).arrayBuffer());
  const { context, control, meter } = await setup(url);
  let graph;
  try {
    const sink = new PcmSink({ outputRateHz: context.sampleRate, readAsset: () => midi, readBank: (bank) => bank.id === "plain" ? plain : compressed });
    graph = await connectSinkToGraph(context, sink, { workletUrl: url });
    graph.node.connect(meter);
    const setBank = (bank) => graph.send({ kind: "setBank", bankKind: "soundfont", bank });
    const plainRef = { source: "bundled", id: "plain", sha256: null };
    let accepted = waitMessage(graph.node.port, "bank.accepted");
    setBank(plainRef);
    await accepted;
    const failure = waitMessage(graph.node.port, "decoder.error");
    setBank({ source: "bundled", id: "compressed", sha256: null });
    control.port.postMessage({ kind: "reject" });
    await failure;
    const retained = sink.currentBank?.id;
    const ready = waitMessage(graph.node.port, "ready");
    graph.send({ kind: "load", voice: 4, track: "music", asset: "media/test.mid", data: midi });
    const { lengthTicks } = await ready;
    if (lengthTicks !== 120) throw new Error(`unexpected MIDI fixture length: ${lengthTicks}`);
    graph.send({ kind: "play", voice: 4, cue: 4, loop: true, volume: 100, positionTicks: 0 });
    // Let the audio thread advance past the original one-shot's end before observing the retained bank.
    // A delayed renderer must not miss the only sounding portion; sample a complete loop including its silent tail.
    await measure(meter, Math.ceil(context.sampleRate * (lengthTicks / 60 + 1)));
    const energy = await measure(meter, Math.ceil(context.sampleRate * lengthTicks / 60) + 128);
    graph.send({ kind: "stop", voice: 4 });
    accepted = waitMessage(graph.node.port, "bank.accepted");
    setBank(null);
    await accepted;
    const reset = sink.currentBank === null;
    accepted = waitMessage(graph.node.port, "bank.accepted");
    setBank(plainRef);
    await accepted;
    return { retained, energy, reset, restored: sink.currentBank?.id };
  } finally {
    graph?.disconnect();
    await context.close();
  }
}

/** A decoder that never settles must not hold unrelated voices or a replacement bank hostage. */
export async function probePendingIsolation(url) {
  const wav = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/pcm16-mono-8000.wav")).arrayBuffer());
  const midi = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid")).arrayBuffer());
  const compressed = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf3")).arrayBuffer());
  const plain = new Uint8Array(await (await fetch("/media/soundfonts/TK-16.sf2")).arrayBuffer());
  const { context, processor, meter } = await setup(url);
  try {
    const send = (message) => processor.port.postMessage({ kind: "message", message });
    const fence = async () => {
      const response = waitMessage(processor.port, "latency");
      processor.port.postMessage({ kind: "latency" });
      await response;
    };
    const load = (voice) => send({ kind: "load", voice, track: "sfx", asset: "media/test.wav", data: wav });
    const play = (voice) => send({ kind: "play", voice, cue: voice, loop: true, volume: 100, positionTicks: 0 });
    load(1); play(1);
    send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "compressed", sha256: null }, bankBytes: compressed, bankSha: "compressed" });
    send({ kind: "pause", voice: 1 });
    await fence();
    const paused = await measure(meter);
    send({ kind: "resume", voice: 1 });
    await fence();
    const resumed = await measure(meter);
    send({ kind: "setVolume", scope: "master", voice: null, bus: null, volume: 0 });
    await fence();
    const muted = await measure(meter);
    send({ kind: "setVolume", scope: "master", voice: null, bus: null, volume: 100 });
    send({ kind: "stop", voice: 1 });
    await fence();
    const stopped = await measure(meter);
    load(2); play(2);
    await fence();
    const unrelated = await measure(meter);
    send({ kind: "stop", voice: 2 });
    send({ kind: "load", voice: 3, track: "music", asset: "media/test.mid", data: midi });
    const ready = waitMessage(processor.port, "ready");
    send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "plain", sha256: null }, bankBytes: plain, bankSha: "plain" });
    await ready;
    play(3);
    await fence();
    const superseded = await measure(meter, 48000);
    send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "compressed", sha256: null }, bankBytes: compressed, bankSha: "compressed" });
    const resetAck = waitMessage(processor.port, "bank.accepted");
    send({ kind: "setBank", bankKind: "soundfont", bank: null, bankBytes: null, bankSha: null });
    const reset = (await resetAck).bank === null;
    return { paused, resumed, muted, stopped, unrelated, superseded, reset };
  } finally {
    await context.close();
  }
}

/** Release the decoder after replacing a pending bank and observe every actual bank installation. */
export async function probeReleasedSupersession(url, replacement) {
  const compressed = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf3")).arrayBuffer());
  const plain = new Uint8Array(await (await fetch("/media/soundfonts/TK-16.sf2")).arrayBuffer());
  const { context, control, processor } = await setup(url);
  try {
    const installed = [];
    processor.port.addEventListener("message", ({ data }) => {
      if (data.kind === "bank.accepted") installed.push(data.bank?.id ?? null);
    });
    const sendBank = (id, bytes) => processor.port.postMessage({ kind: "message", message: {
      kind: "setBank", bankKind: "soundfont", bank: id === null ? null : { source: "bundled", id, sha256: null },
      bankBytes: bytes, bankSha: id,
    } });
    sendBank("old", compressed);
    const accepted = replacement === "compressed" ? null : waitMessage(processor.port, "bank.accepted");
    sendBank(replacement === "none" ? null : replacement, replacement === "none" ? null : replacement === "plain" ? plain : compressed);
    if (accepted !== null) await accepted;
    const decoded = waitMessage(control.port, "decoded");
    control.port.postMessage({ kind: "resolve" });
    await decoded;
    const fence = waitMessage(processor.port, "latency");
    processor.port.postMessage({ kind: "latency" });
    await fence;
    return installed;
  } finally {
    await context.close();
  }
}
/** Exercise the production AudioWorklet loader and ScriptProcessor fallback under a generated VS Code webview CSP. */
export async function probeProductionAudioSink({ workletUrl, sf3Url, sf2Url, midiUrl, captureWorkletWasm = false }) {
  const fetchBytes = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`could not load audio probe asset ${url}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const context = new AudioContext();
  const waitForVoice = new Map();
  const events = [];
  const bankBytes = new Map([
    ["sf3", await fetchBytes(sf3Url)],
    ["sf2", await fetchBytes(sf2Url)],
  ]);
  const midi = await fetchBytes(midiUrl);
  const sink = new PcmSink({
    outputRateHz: context.sampleRate,
    readAsset: () => midi,
    readBank: (bank) => bankBytes.get(bank.id) ?? null,
    onEvent: (event) => {
      events.push(event);
      const resolve = event.voice === null ? undefined : waitForVoice.get(event.voice);
      if (resolve !== undefined && (event.kind === "ready" || event.kind === "error")) {
        waitForVoice.delete(event.voice);
        resolve(event);
      }
    },
  });
  try {
    await context.resume();
    const graph = await connectSinkToGraph(context, sink, { workletUrl });
    const analyser = context.createAnalyser();
    graph.node.connect(analyser);
    analyser.connect(context.destination);
    const readPeak = () => {
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      return peak;
    };
    const measure = async () => {
      let peak = 0;
      for (let attempt = 0; attempt < 20 && peak === 0; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        peak = readPeak();
      }
      return peak;
    };
    const stopAndMeasureSilence = async (voice) => {
      graph.send({ kind: "stop", voice });
      let quietWindows = 0;
      let peak = 0;
      for (let attempt = 0; attempt < 20 && quietWindows < 3; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const current = readPeak();
        peak = Math.max(peak, current);
        quietWindows = current <= 0.00001 ? quietWindows + 1 : 0;
      }
      return { peak, quietWindows };
    };
    const play = async (id, voice, voiceMidi = midi) => {
      const outcome = new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ kind: "timeout" }), 10_000);
        waitForVoice.set(voice, (event) => {
          clearTimeout(timer);
          resolve(event);
        });
      });
      graph.send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id, sha256: null } });
      graph.send({ kind: "load", voice, track: "music", asset: "media/test.mid", data: voiceMidi });
      const result = await outcome;
      if (result.kind === "ready") {
        graph.send({ kind: "play", voice, cue: voice, loop: true, volume: 100, positionTicks: 0 });
        return { result, peak: await measure() };
      }
      return { result, peak: 0 };
    };
    const silentMidi = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0,
      0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 4, 0, 0xff, 0x2f, 0,
    ]);
    const sf3 = await play("sf3", 1);
    const maskedSilentSf2 = await play("sf2", 2, silentMidi);
    graph.send({ kind: "stop", voice: 2 });
    const sf3Silence = await stopAndMeasureSilence(1);
    const sf2 = await play("sf2", 3);
    const wasmUses = [];
    if (captureWorkletWasm && graph.node instanceof AudioWorkletNode) {
      const monitor = new AudioWorkletNode(context, "tkr-wasm-source-probe");
      monitor.connect(context.destination);
      const observed = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("worklet wasm source probe timed out")), 5000);
        monitor.port.onmessage = ({ data }) => {
          clearTimeout(timer);
          resolve(data);
        };
      });
      monitor.port.postMessage("sources");
      wasmUses.push(...await observed);
      monitor.disconnect();
    }
    graph.disconnect();
    return { nodeType: graph.node.constructor.name, sf3, maskedSilentSf2, sf3Silence, sf2, events: events.filter((event) => typeof event !== "function"), wasmUses };
  } finally {
    await context.close();
  }
}
/** Prove the page decoder stays pending while the rendering worklet decoder rejects and SF2 still produces PCM. */
export async function probeSf2WhileDecoderPending(workletUrl) {
  const bankBytes = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf2")).arrayBuffer());
  const sf3Bytes = new Uint8Array(await (await fetch("/packages/synth/test/fixtures/test-minimal.sf3")).arrayBuffer());
  const midi = new Uint8Array(await (await fetch("/packages/core/test/fixtures/audio/files/midi0-480-default-tempo.mid")).arrayBuffer());
  const context = new AudioContext();
  const pendingVoices = new Map();
  let resolveDecoderFailure;
  const observedEvents = [];
  const contextSnapshots = [];
  const snapshotContext = (stage) => {
    if (contextSnapshots.length < 8) {
      contextSnapshots.push({ stage, state: context.state, currentTime: context.currentTime, sampleRate: context.sampleRate });
    }
  };
  const sink = new PcmSink({
    outputRateHz: context.sampleRate,
    readAsset: () => midi,
    readBank: (bank) => bank.id === "sf2" ? bankBytes : bank.id === "sf3" ? sf3Bytes : null,
    onEvent: (event) => {
      if (observedEvents.length < 16) {
        const summary = { kind: event.kind };
        if ("voice" in event) summary.voice = event.voice;
        if (event.kind === "error") {
          summary.code = event.code;
          summary.detail = event.detail.slice(0, 256);
        }
        observedEvents.push(summary);
      }
      if (event.kind === "error" && event.voice === null && event.code === "audio.decoder-unavailable") {
        resolveDecoderFailure?.(event);
      }
      const resolve = event.voice === null ? undefined : pendingVoices.get(event.voice);
      if (resolve !== undefined && (event.kind === "ready" || event.kind === "error")) {
        pendingVoices.delete(event.voice);
        resolve(event);
      }
    },
  });
  const waitForReady = (voice) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`SF2 voice ${voice} did not become ready`)), 10_000);
    pendingVoices.set(voice, (event) => {
      clearTimeout(timer);
      resolve(event);
    });
  });
  try {
    if (typeof context.setSinkId !== "function") {
      throw new Error("SF2 decoder-isolation probe requires AudioContext.setSinkId for its silent output sink");
    }
    await context.setSinkId({ type: "none" });
    await context.resume();
    snapshotContext("resumed");
    const graph = await connectSinkToGraph(context, sink, { workletUrl });
    const meter = new AudioWorkletNode(context, "decoder-probe-meter");
    graph.node.connect(meter);
    meter.connect(context.destination);
    const control = new AudioWorkletNode(context, "decoder-probe-control");
    control.connect(context.destination);
    const pending = waitMessage(control.port, "pending");
    control.port.postMessage({ kind: "pending" });
    await pending;
    // Control the meter with 24,000 silent frames followed by a deterministic signal.
    const measurementControl = await measureCapture(meter, 24_128, { silenceFrames: 24_000, level: 0.25 });
    if (measurementControl.firstWindowEnergy !== 0 || measurementControl.lateWindowEnergy <= 0.0001
      || measurementControl.energy <= 0.0001 || measurementControl.frames !== 24_128) {
      throw new Error(`worklet meter missed deterministic late-signal control: ${JSON.stringify(measurementControl)}`);
    }
    snapshotContext("graph-connected");

    const initialReady = waitForReady(1);
    graph.send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "sf2", sha256: null } });
    graph.send({ kind: "load", voice: 1, track: "music", asset: "media/test.mid", data: midi });
    const initial = await initialReady;
    if (initial.kind !== "ready") throw new Error(`SF2 voice failed before decoder rejection: ${JSON.stringify(initial)}`);
    graph.send({ kind: "play", voice: 1, cue: 1, loop: true, volume: 100, positionTicks: 0 });
    // The MIDI fixture loops every two seconds; include a full loop so slow host AudioWorklets have time to render it.
    const beforeFailureEnergy = await measure(meter, Math.ceil(context.sampleRate * 3));
    snapshotContext("initial-sf2-rendered");
    graph.send({ kind: "stop", voice: 1 });

    const decoderFailure = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("rendering worklet decoder rejection was not observed")), 5000);
      resolveDecoderFailure = (event) => {
        clearTimeout(timer);
        resolve(event);
      };
    });
    graph.send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "sf3", sha256: null } });
    control.port.postMessage({ kind: "reject" });
    const rejected = await decoderFailure;
    snapshotContext("worklet-decoder-rejected");
    if (!rejected.detail.includes("worklet-decoder-probe-failure")) {
      throw new Error(`rendering worklet decoder rejected unexpectedly: ${JSON.stringify(rejected)}`);
    }

    const afterReady = waitForReady(2);
    graph.send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "sf2", sha256: null } });
    graph.send({ kind: "load", voice: 2, track: "music", asset: "media/test.mid", data: midi });
    const ready = await afterReady;
    if (ready.kind !== "ready") throw new Error(`SF2 voice failed after decoder rejection: ${JSON.stringify(ready)}`);
    const afterFailureFrames = Math.ceil(context.sampleRate * 3);
    const firstWindowFrames = Math.min(afterFailureFrames, 24_000);
    const armed = waitMessage(meter.port, "armed", 5000, (event) => event.voice === 2);
    meter.port.postMessage({ kind: "arm", voice: 2, frames: afterFailureFrames, firstWindowFrames });
    const armedTiming = await armed;
    const captureTimeoutMs = Math.max(5000, Math.ceil(afterFailureFrames / context.sampleRate * 1000 * 3));
    const captureResult = waitForMeasurement(meter.port, captureTimeoutMs, afterFailureFrames);
    const playHandled = waitMessage(graph.node.port, "probe.play-handled", 5000, (event) => event.voice === 2);
    const probeObservations = [];
    const observeProbe = ({ data }) => {
      if (data?.kind === "probe.play-handled" || data?.kind === "probe.first-nonzero") probeObservations.push(data);
    };
    graph.node.port.addEventListener("message", observeProbe);
    graph.send({ kind: "play", voice: 2, cue: 2, loop: true, volume: 100, positionTicks: 0 });
    const [playTiming, capture] = await Promise.all([playHandled, captureResult]);
    graph.node.port.removeEventListener("message", observeProbe);
    const firstNonzero = probeObservations.find((event) => event.kind === "probe.first-nonzero") ?? null;
    const energy = capture.energy;
    snapshotContext("post-rejection-sf2-rendered");
    graph.send({ kind: "stop", voice: 2 });
    control.disconnect();
    meter.disconnect();
    graph.disconnect();
    return {
      ready: ready.kind,
      beforeFailureEnergy,
      energy,
      firstWindowEnergy: capture.firstWindowEnergy,
      lateWindowEnergy: capture.lateWindowEnergy,
      firstWindowFrames: capture.firstWindowFrames,
      meterArmedFrame: armedTiming.frame,
      playVoice: playTiming.voice,
      sampleRate: context.sampleRate,
      captureFrames: capture.frames,
      capturePlayFrame: capture.playHandledFrame,
      capturePlayVoice: capture.playVoice,
      voiceIsolated: capture.voiceIsolated,
      playToFirstNonzeroFrames: firstNonzero === null ? null : firstNonzero.frame - playTiming.frame,
      playHandledFrame: playTiming.frame,
      playPositionTicks: playTiming.positionTicks,
      voiceAtPlay: {
        sourceType: playTiming.sourceType,
        cursorFrames: playTiming.cursorFrames,
        cursorTicks: playTiming.cursorTicks,
        playing: playTiming.playing,
        loop: playTiming.loop,
        lengthTicks: playTiming.lengthTicks,
        lengthFrames: playTiming.lengthFrames,
        midiTimeline: playTiming.midiTimeline,
      },
      firstNonzero,
      captureStartFrame: capture.startFrame,
      captureEndFrame: capture.endFrame,
      playToCaptureFrames: capture.startFrame - playTiming.frame,
      renderQuantumSize: capture.renderQuantumSize,
      measurementControl: {
        firstWindowEnergy: measurementControl.firstWindowEnergy,
        lateWindowEnergy: measurementControl.lateWindowEnergy,
        energy: measurementControl.energy,
        frames: measurementControl.frames,
      },
      bankBytes: bankBytes.byteLength,
      midiBytes: midi.byteLength,
      outputSink: "none",
      graphNodeType: graph.node.constructor.name,
      contextSnapshots,
      events: observedEvents,
      workletDecoderFailure: { code: rejected.code, detail: rejected.detail },
    };
  } finally {
    await context.close();
  }
}
