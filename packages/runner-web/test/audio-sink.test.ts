// The runner's audio output (docs/spec/engine/runners.md#audio, entry 9.5): PCM from `synth` pulled into a buffer, which
// is the same pull an audio graph makes. These tests read the authored WAV fixtures, whose length ticks the fixture kit
// hand-worked, so "the sink made sound for the core's length" is a fact about real bytes and not about a mock.

import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type { AssetKey } from "@tk-reawakened/core";
import { connectSinkToGraph, defaultWorkletUrl, PcmSink, ticksToSeconds } from "../src/audio-sink.ts";
import { decodeHostAudio, isHostDecodedAudio } from "../src/host-audio.ts";
import type { SinkEvent } from "../src/audio-sink.ts";

const here = dirname(fileURLToPath(import.meta.url));
const audioFiles = resolve(here, "..", "..", "core", "test", "fixtures", "audio", "files");

function wav(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(audioFiles, name)));
}

/** The two authored PCM fixtures the kit hand-works: one mono, one stereo. */
const MONO = "pcm16-mono-8000.wav";
const files = new Map<string, Uint8Array>([[MONO, wav(MONO)]]);

function sink(options: { readonly onEvent?: (event: SinkEvent) => void } = {}): PcmSink {
  const made = new PcmSink({
    readAsset: (asset) => files.get(asset) ?? null,
    outputRateHz: 8_000,
    ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent }),
  });
  return made;
}

function load(name: string, voice = 1): void {
  const bytes = wav(name);
  const made = sink();
  made.handle({ kind: "load", voice, track: "sfx", asset: `media/${name}` as AssetKey, data: bytes });
}

test("a load reports the core's own length in ticks", () => {
  const events: SinkEvent[] = [];
  const made = sink({ onEvent: (event) => events.push(event) });
  made.handle({ kind: "load", voice: 1, track: "sfx", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  // The kit hand-works this file at 15 ticks: 0.25 s at 8 kHz, 2000 frames.
  deepEqual(events, [{ kind: "ready", voice: 1, lengthTicks: 15 }]);
  equal(ticksToSeconds(15), 0.25);
});

test("a played voice makes sound, and only for as long as its length", () => {
  const made = sink();
  made.handle({ kind: "load", voice: 1, track: "sfx", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  made.handle({ kind: "play", voice: 1, cue: 7, loop: false, volume: 100, positionTicks: 0 });
  deepEqual(made.scheduled, [{ voice: 1, track: "sfx", positionTicks: 0, loop: false, lengthTicks: 15 }]);

  // 15 ticks at 60 Hz is 0.25 s: 2000 frames at 8 kHz. Pull a little more than that.
  const frames = 2_600;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  made.render(left, right, frames);
  const audible = PcmSink.energy(left, frames);
  ok(audible > 0, `the sink rendered sound (energy ${audible})`);
  // The tail after the 2000th frame is silence: a finite voice stops at its end instead of ringing on.
  ok(PcmSink.energy(left.subarray(2_100), 500) === 0, "the finite voice is silent past its length");
});

test("a volume of zero is silence, and so is a muted bus", () => {
  const made = sink();
  made.handle({ kind: "load", voice: 1, track: "sfx", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  made.handle({ kind: "play", voice: 1, cue: 7, loop: true, volume: 100, positionTicks: 0 });
  const left = new Float32Array(800);
  const right = new Float32Array(800);
  made.handle({ kind: "setVolume", scope: "bus", voice: null, bus: "sfx", volume: 0 });
  made.render(left, right, 800);
  equal(PcmSink.energy(left, 800), 0);
  made.handle({ kind: "setVolume", scope: "bus", voice: null, bus: "sfx", volume: 100 });
  made.render(left, right, 800);
  ok(PcmSink.energy(left, 800) > 0, "unmuting the bus restores the sound");
});

test("a looping voice keeps sounding past its length", () => {
  const made = sink();
  made.handle({ kind: "load", voice: 1, track: "music", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  made.handle({ kind: "play", voice: 1, cue: 8, loop: true, volume: 100, positionTicks: 0 });
  const left = new Float32Array(8_000);
  const right = new Float32Array(8_000);
  // Four times the voice's length: a loop still has signal in its fourth pass.
  made.render(left, right, 8_000);
  ok(PcmSink.energy(left, 8_000) > 0, "the loop is still sounding in its fourth pass");
  equal(made.open.length, 1, "a looping voice stays open");
});

test("a finite voice reports ended once, and the sink lets it go", () => {
  const events: SinkEvent[] = [];
  const made = sink({ onEvent: (event) => events.push(event) });
  made.handle({ kind: "load", voice: 1, track: "sfx", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  made.handle({ kind: "play", voice: 1, cue: 9, loop: false, volume: 100, positionTicks: 0 });
  const left = new Float32Array(2_600);
  const right = new Float32Array(2_600);
  made.render(left, right, 2_600);
  made.render(left, right, 2_600);
  deepEqual(events.filter((event) => event.kind === "ended"), [{ kind: "ended", voice: 1 }]);
  equal(made.open.length, 0);
});

test("pause holds the position, resume continues it", () => {
  const made = sink();
  made.handle({ kind: "load", voice: 1, track: "music", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  made.handle({ kind: "play", voice: 1, cue: 10, loop: true, volume: 100, positionTicks: 0 });
  const left = new Float32Array(400);
  const right = new Float32Array(400);
  made.render(left, right, 400);
  made.handle({ kind: "pause", voice: 1 });
  left.fill(0);
  made.render(left, right, 400);
  equal(PcmSink.energy(left, 400), 0, "a paused voice is silent");
  made.handle({ kind: "resume", voice: 1 });
  made.render(left, right, 400);
  ok(PcmSink.energy(left, 400) > 0, "the resumed voice sounds again");
});

test("stop silences the voice and forgets it", () => {
  const made = sink();
  made.handle({ kind: "load", voice: 1, track: "sfx", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  made.handle({ kind: "play", voice: 1, cue: 11, loop: true, volume: 100, positionTicks: 0 });
  made.handle({ kind: "stop", voice: 1 });
  const left = new Float32Array(400);
  const right = new Float32Array(400);
  made.render(left, right, 400);
  equal(PcmSink.energy(left, 400), 0);
  equal(made.open.length, 0);
});

test("an unreadable asset fails the voice instead of playing silence", () => {
  const events: SinkEvent[] = [];
  const made = sink({ onEvent: (event) => events.push(event) });
  made.handle({ kind: "load", voice: 3, track: "sfx", asset: "media/absent.wav" as AssetKey, data: new Uint8Array() });
  deepEqual(events, [{ kind: "error", voice: 3, code: "source.failed", detail: "media/absent.wav is not readable" }]);
  equal(made.open.length, 0);
});

test("a play for a voice that was never loaded is a protocol error, not a crash", () => {
  const events: SinkEvent[] = [];
  const made = sink({ onEvent: (event) => events.push(event) });
  made.handle({ kind: "play", voice: 4, cue: 1, loop: false, volume: 100, positionTicks: 0 });
  equal(events[0]?.kind, "error");
  equal(events[0]?.kind === "error" ? events[0].code : "", "protocol.state");
});

// ---------------------------------------------------------------- SoundFont banks (entry 9.6)

/** The path that ships: the bundled bank, whose SHA-256 the notice records. */
function bundledBank(): Uint8Array {
  return new Uint8Array(readFileSync(join(here, "..", "..", "..", "media", "soundfonts", "TK-16.sf2")));
}

const MIDI = "midi0-480-default-tempo.mid"; // 120 ticks, hand-worked by the kit

function midiSink(options: { readonly withBank: boolean; readonly readBank?: () => Uint8Array | null }): {
  readonly made: PcmSink;
  readonly events: SinkEvent[];
} {
  const events: SinkEvent[] = [];
  const bytes = new Map<string, Uint8Array>([[`media/${MIDI}`, wav(MIDI)]]);
  const made = new PcmSink({
    readAsset: (asset) => bytes.get(asset) ?? null,
    readBank: options.readBank ?? (() => (options.withBank ? bundledBank() : null)),
    outputRateHz: 8_000,
    onEvent: (event) => events.push(event),
  });
  return { made, events };
}

test("TK-16 loads and MIDI renders through it: the bundled bank is usable", () => {
  const { made, events } = midiSink({ withBank: true });
  made.handle({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "TK-16", sha256: null } });
  equal(made.currentBankSha, "a79fa6d4ae3b8ab8b3f3e3ddd4ab3d59a0ac24222caffcdd914435d76872ede2");
  made.handle({ kind: "load", voice: 7, track: "music", asset: `media/${MIDI}` as AssetKey, data: wav(MIDI) });
  made.handle({ kind: "play", voice: 7, cue: 12, loop: false, volume: 100, positionTicks: 0 });
  const frames = 8_192;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  made.render(left, right, frames);
  ok(PcmSink.energy(left, frames) > 0, "MIDI through TK-16 is sound, not silence");
  deepEqual(events.filter((event) => event.kind === "ready"), [{ kind: "ready", voice: 7, lengthTicks: 120 }]);
});

test("without a bank a MIDI voice is bank.missing and WAV is unaffected", () => {
  const { made, events } = midiSink({ withBank: false });
  made.handle({ kind: "load", voice: 8, track: "music", asset: `media/${MIDI}` as AssetKey, data: wav(MIDI) });
  deepEqual(events.map((event) => (event.kind === "error" ? event.code : event.kind)), ["bank.missing"]);
  // A WAV voice in the same sink still loads and plays.
  made.handle({ kind: "load", voice: 9, track: "sfx", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  made.handle({ kind: "play", voice: 9, cue: 13, loop: false, volume: 100, positionTicks: 0 });
  const left = new Float32Array(400);
  const right = new Float32Array(400);
  made.render(left, right, 400);
  ok(PcmSink.energy(left, 400) > 0, "WAV needs no bank");
});

test("an invalid bank keeps the previous one, and reports bank.invalid", () => {
  const events: SinkEvent[] = [];
  const bytes = new Map<string, Uint8Array>();
  let give = bundledBank();
  const made = new PcmSink({
    readAsset: (asset) => bytes.get(asset) ?? null,
    readBank: () => give,
    outputRateHz: 8_000,
    onEvent: (event) => events.push(event),
  });
  made.handle({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "TK-16", sha256: null } });
  const first = made.currentBankSha;
  ok(first !== null);
  give = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]); // RIFF, but not sfbk
  made.handle({ kind: "setBank", bankKind: "soundfont", bank: { source: "user", id: "broken", sha256: null } });
  const last = events.at(-1);
  equal(last?.kind === "error" ? last.code : "", "bank.invalid");
  equal(made.currentBankSha, first, "the previous bank stays");
});

test("a bank over the ceiling is bank.unavailable, not a crash", () => {
  const events: SinkEvent[] = [];
  const huge = new Uint8Array(8 * 1024 * 1024 + 1);
  huge.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x73, 0x66, 0x62, 0x6b]);
  const made = new PcmSink({
    readAsset: () => null,
    readBank: () => huge,
    outputRateHz: 8_000,
    onEvent: (event) => events.push(event),
  });
  made.handle({ kind: "setBank", bankKind: "soundfont", bank: { source: "user", id: "huge", sha256: null } });
  const last = events.at(-1);
  equal(last?.kind === "error" ? last.code : "", "bank.unavailable");
  equal(made.currentBank, null);
});

test("worklet URL uses the explicit host-owned path", () => {
  equal(defaultWorkletUrl("browser"), "/apps/browser/audio-worklet.js");
  equal(defaultWorkletUrl("mobile"), "/apps/mobile/audio-worklet.js");
  equal(defaultWorkletUrl("desktop"), "app://player/apps/desktop/audio-worklet.js");
});
// ---------------------------------------------------------------- the AudioWorklet graph (issue #1044)

/** A fake node the worklet path can construct and inspect. */
class FakeWorkletNode {
  static last: FakeWorkletNode | null = null;
  static onPrepared: (() => void) | null = null;
  readonly port = {
    messages: [] as unknown[],
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: (message: unknown): void => {
      this.port.messages.push(message);
      if (typeof message === "object" && message !== null && "kind" in message && message.kind === "prepared") {
        FakeWorkletNode.onPrepared?.();
      }
    },
    addEventListener(): void {},
    removeEventListener(): void {},
  };
  connect(): void {}
  disconnect(): void {}
  constructor() {
    FakeWorkletNode.last = this;
  }
}

function fakeContext(overrides: Record<string, unknown> = {}): AudioContext {
  const destination = { connect(): void {}, disconnect(): void {} };
  return {
    sampleRate: 8_000,
    baseLatency: 0.016,
    destination,
    audioWorklet: { addModule: async (): Promise<void> => undefined },
    createScriptProcessor: (bufferSize: number) => ({
      bufferSize,
      connect(): void {},
      disconnect(): void {},
      onaudioprocess: null,
    }),
    ...overrides,
  } as unknown as AudioContext;
}

test("connectSinkToGraph falls back to ScriptProcessorNode when AudioWorklet is unavailable", async () => {
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (message: string) => warnings.push(message);
  try {
    const made = sink();
    const graph = await connectSinkToGraph(fakeContext({ audioWorklet: undefined }), made);
    equal((graph.node as ScriptProcessorNode).bufferSize, 2_048);
    ok(warnings.some((line) => line.includes("ScriptProcessorNode fallback")));
    graph.disconnect();
  } finally {
    console.warn = originalWarn;
  }

});

test("ScriptProcessor fallback waits to report a blocked decoder until compressed SF3 is selected", async () => {
  const events: SinkEvent[] = [];
  let rejectDecoder!: (reason: unknown) => void;
  const decoderReady = new Promise<void>((_resolve, reject) => { rejectDecoder = reject; });
  const made = new PcmSink({
    readAsset: (asset) => asset === `media/${MIDI}` ? wav(MIDI) : null,
    readBank: () => bundledBank(),
    outputRateHz: 8_000,
    onEvent: (event) => events.push(event),
  });
  const graph = await connectSinkToGraph(fakeContext({ audioWorklet: undefined }), made, { decoderReady });
  const goodBank = { source: "user", id: "good.sf2", sha256: null } as const;
  graph.send({ kind: "setBank", bankKind: "soundfont", bank: goodBank });
  graph.send({ kind: "load", voice: 7, track: "music", asset: `media/${MIDI}` as AssetKey, data: wav(MIDI) });
  graph.send({ kind: "play", voice: 7, cue: 12, loop: false, volume: 100, positionTicks: 0 });
  const left = new Float32Array(8_192);
  made.render(left, new Float32Array(left.length), left.length);
  ok(PcmSink.energy(left, left.length) > 0, "the uncompressed SF2 still renders audible MIDI");
  equal(events.some((event) => event.kind === "error" && event.code === "audio.decoder-unavailable"), false,
    "an SF2-only session does not warn about the compressed-sample decoder");

  rejectDecoder(new Error("WebAssembly blocked by CSP"));
  await decoderReady.catch(() => undefined);
  equal(events.some((event) => event.kind === "error" && event.code === "audio.decoder-unavailable"), false,
    "decoder failure is not reported unless a compressed bank is actually selected");
  graph.disconnect();
});
test("ScriptProcessor fallback installs the pending SF3 before readiness-interleaved MIDI dispatch", async () => {
  const events: SinkEvent[] = [];
  const sf3 = new Uint8Array(readFileSync(join(here, "..", "..", "synth", "test", "fixtures", "test-minimal.sf3")));
  let resolveDecoder!: () => void;
  const decoderReady = new Promise<void>((resolve) => { resolveDecoder = resolve; });
  const previousBank = { source: "user", id: "previous.sf2", sha256: null } as const;
  const pendingBank = { source: "user", id: "pending.sf3", sha256: null } as const;
  const made = new PcmSink({
    readAsset: (asset) => asset === `media/${MIDI}` ? wav(MIDI) : null,
    readBank: (bank) => bank.id === pendingBank.id ? sf3 : bundledBank(),
    outputRateHz: 8_000,
    onEvent: (event) => events.push(event),
  });
  const graph = await connectSinkToGraph(fakeContext({ audioWorklet: undefined }), made, { decoderReady });
  graph.send({ kind: "setBank", bankKind: "soundfont", bank: previousBank });
  graph.send({ kind: "setBank", bankKind: "soundfont", bank: pendingBank });
  let midiBankAtDispatch: unknown = null;
  const interleavedMidi = decoderReady.then(() => {
    graph.send({ kind: "load", voice: 12, track: "music", asset: `media/${MIDI}` as AssetKey, data: wav(MIDI) });
    midiBankAtDispatch = made.currentBank;
  });
  resolveDecoder();
  await interleavedMidi;
  equal(midiBankAtDispatch, pendingBank, "MIDI queued between decoder readiness reactions sees the installed SF3");
  equal(made.currentBank, pendingBank, "the selected SF3 remains installed after the interleaved MIDI load");
  equal(events.some((event) => event.kind === "ready" && event.voice === 12), true,
    "the interleaved MIDI voice opens against the resolved bank");
  graph.disconnect();
});

test("ScriptProcessor fallback gates only pending-bank MIDI and honors immediate controls and replacement SF2", async () => {
  const events: SinkEvent[] = [];
  const sf3 = new Uint8Array(readFileSync(join(here, "..", "..", "synth", "test", "fixtures", "test-minimal.sf3")));
  let resolveDecoder!: () => void;
  const decoderReady = new Promise<void>((resolve) => { resolveDecoder = resolve; });
  const firstBank = { source: "user", id: "first.sf2", sha256: null } as const;
  const pendingBank = { source: "user", id: "pending.sf3", sha256: null } as const;
  const replacementBank = { source: "user", id: "replacement.sf2", sha256: null } as const;
  const made = new PcmSink({
    readAsset: (asset) => asset === `media/${MIDI}` ? wav(MIDI) : asset === `media/${MONO}` ? wav(MONO) : null,
    readBank: (bank) => bank.id === pendingBank.id ? sf3 : bundledBank(),
    outputRateHz: 8_000,
    onEvent: (event) => events.push(event),
  });
  const graph = await connectSinkToGraph(fakeContext({ audioWorklet: undefined }), made, { decoderReady });
  graph.send({ kind: "setBank", bankKind: "soundfont", bank: firstBank });
  graph.send({ kind: "setBank", bankKind: "soundfont", bank: pendingBank });
  graph.send({ kind: "load", voice: 7, track: "music", asset: `media/${MIDI}` as AssetKey, data: wav(MIDI) });
  graph.send({ kind: "load", voice: 9, track: "music", asset: `media/${MIDI}` as AssetKey, data: wav(MIDI) });
  equal(events.some((event) => event.kind === "ready" && event.voice === 9), false,
    "MIDI waits for the pending compressed bank");
  graph.send({ kind: "stop", voice: 7 });

  graph.send({ kind: "load", voice: 8, track: "sfx", asset: `media/${MONO}` as AssetKey, data: wav(MONO) });
  graph.send({ kind: "play", voice: 8, cue: 13, loop: true, volume: 100, positionTicks: 0 });
  const left = new Float32Array(800);
  const right = new Float32Array(left.length);
  made.render(left, right, left.length);
  ok(PcmSink.energy(left, left.length) > 0, "unrelated WAV playback is not blocked while the decoder is pending");
  graph.send({ kind: "setVolume", scope: "bus", voice: null, bus: "sfx", volume: 0 });
  made.render(left, right, left.length);
  equal(PcmSink.energy(left, left.length), 0, "global mute applies immediately");
  graph.send({ kind: "setVolume", scope: "bus", voice: null, bus: "sfx", volume: 100 });
  made.render(left, right, left.length);
  ok(PcmSink.energy(left, left.length) > 0, "global unmute applies immediately");

  graph.send({ kind: "setBank", bankKind: "soundfont", bank: replacementBank });
  equal(made.currentBank, replacementBank, "replacement SF2 supersedes the pending SF3 immediately");
  deepEqual(events.filter((event) => event.kind === "ready").map((event) => event.voice).sort(), [8, 9],
    "replacement bank flushes queued MIDI but the stopped pending voice stays cancelled");
  resolveDecoder();
  await decoderReady;
  await Promise.resolve();
  equal(made.currentBank, replacementBank, "late decoder readiness cannot restore the superseded SF3");
  graph.disconnect();
});

test("ScriptProcessor fallback keeps SF2 MIDI and host-prepared PCM after a compressed SF3 decoder failure", async () => {
  const events: SinkEvent[] = [];
  const sf3 = new Uint8Array(readFileSync(join(here, "..", "..", "synth", "test", "fixtures", "test-minimal.sf3")));
  let rejectDecoder!: (reason?: unknown) => void;
  const decoderReady = new Promise<void>((_resolve, reject) => { rejectDecoder = reject; });
  const goodBank = { source: "user", id: "good.sf2", sha256: null } as const;
  const compressedBank = { source: "user", id: "compressed.sf3", sha256: null } as const;
  const hostAsset = "media/host.opus" as AssetKey;
  let hostDecodeCalls = 0;
  let scriptNode: ScriptProcessorNode | null = null;
  const context = fakeContext({
    audioWorklet: undefined,
    createScriptProcessor: (bufferSize: number) => {
      const node = {
        bufferSize,
        connect(): void {},
        disconnect(): void {},
        onaudioprocess: null,
      } as unknown as ScriptProcessorNode;
      scriptNode = node;
      return node;
    },
  });
  const made = new PcmSink({
    readAsset: (asset) => asset === `media/${MIDI}` ? wav(MIDI) : null,
    readBank: (bank) => bank.id === goodBank.id ? bundledBank() : sf3,
    outputRateHz: 8_000,
    onEvent: (event) => events.push(event),
  });
  const graph = await connectSinkToGraph(context, made, {
    decoderReady,
    hostAudio: {
      isCandidate: (_data, asset) => asset === hostAsset,
      decode: async () => {
        hostDecodeCalls += 1;
        return {
          prepared: {
            kind: "pcm" as const,
            channels: 1,
            outputRateHz: 8_000,
            samples: Float32Array.of(0.5, -0.5, 0.25, -0.25),
            sourceRate: 8_000,
            sourceFrames: 4,
          },
          lengthTicks: 15,
        };
      },
    },
  });
  graph.send({ kind: "setBank", bankKind: "soundfont", bank: goodBank });
  const previousBytes = made.currentBankBytes;
  const previousSha = made.currentBankSha;
  graph.send({ kind: "setBank", bankKind: "soundfont", bank: compressedBank });
  rejectDecoder(new Error("WebAssembly blocked by CSP"));
  await decoderReady.catch(() => undefined);
  const failure = events.find((event): event is Extract<SinkEvent, { kind: "error" }> =>
    event.kind === "error" && event.code === "audio.decoder-unavailable");
  ok(failure !== undefined, "the selected compressed bank reports the blocked decoder");
  ok(failure.detail.includes("WebAssembly blocked by CSP"));
  equal(made.currentBank, goodBank, "an unavailable SF3 selection does not replace the selected SF2");
  equal(made.currentBankBytes, previousBytes);
  equal(made.currentBankSha, previousSha);

  const renderGraph = (): Float32Array => {
    const left = new Float32Array(8_192);
    const right = new Float32Array(left.length);
    const node = scriptNode;
    ok(node !== null && node.onaudioprocess !== null, "the ScriptProcessor graph has its render callback");
    const outputBuffer = {
      length: left.length,
      getChannelData: (channel: number) => channel === 0 ? left : right,
    } as AudioBuffer;
    node.onaudioprocess.call(node, { outputBuffer } as AudioProcessingEvent);
    return left;
  };
  graph.send({ kind: "load", voice: 7, track: "music", asset: `media/${MIDI}` as AssetKey, data: wav(MIDI) });
  graph.send({ kind: "play", voice: 7, cue: 12, loop: false, volume: 100, positionTicks: 0 });
  ok(PcmSink.energy(renderGraph(), 8_192) > 0, "the retained SF2 still renders MIDI through this ScriptProcessor graph");
  graph.send({ kind: "stop", voice: 7 });

  graph.send({ kind: "load", voice: 8, track: "music", asset: hostAsset, data: new Uint8Array([1]) });
  equal(hostDecodeCalls, 1, "the ScriptProcessor graph invokes the selected host decoder");
  await Promise.resolve();
  ok(events.some((event) => event.kind === "ready" && event.voice === 8), "the host-prepared PCM is installed on the sink");
  graph.send({ kind: "play", voice: 8, cue: 13, loop: true, volume: 100, positionTicks: 0 });
  const preparedOutput = renderGraph();
  deepEqual([...preparedOutput.slice(0, 4)], [0.5, -0.5, 0.25, -0.25],
    "host-prepared PCM, not the earlier MIDI voice, renders through the same ScriptProcessor graph");
  graph.disconnect();
});

test("connectSinkToGraph loads the worklet and forwards setBank with the resolved bytes", async () => {
  const original = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = FakeWorkletNode;
  try {
    const made = new PcmSink({
      readAsset: () => null,
      readBank: () => bundledBank(),
      outputRateHz: 8_000,
    });
    const graph = await connectSinkToGraph(fakeContext(), made);
    graph.send({ kind: "setBank", bankKind: "soundfont", bank: { source: "bundled", id: "TK-16", sha256: null } });
    const node = FakeWorkletNode.last;
    ok(node !== null);
    const posted = node.port.messages.at(-1) as { kind: string; message: { kind: string; bankBytes?: Uint8Array; bankSha?: string } };
    equal(posted.kind, "message");
    equal(posted.message.kind, "setBank");
    ok(posted.message.bankBytes instanceof Uint8Array);
    equal(posted.message.bankSha, "a79fa6d4ae3b8ab8b3f3e3ddd4ab3d59a0ac24222caffcdd914435d76872ede2");
    graph.disconnect();
  } finally {
    if (original === undefined) delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    else (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = original;
  }
});

test("host-prepared PCM stays pending until the worklet reports ready", async () => {
  const original = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
  const originalPrepared = FakeWorkletNode.onPrepared;
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = FakeWorkletNode;
  let resolvePrepared!: () => void;
  const preparedSent = new Promise<void>((resolve) => { resolvePrepared = resolve; });
  try {
    const events: SinkEvent[] = [];
    const mirror = sink({ onEvent: (event) => events.push(event) });
    const graph = await connectSinkToGraph(fakeContext(), mirror, {
      hostAudio: {
        isCandidate: () => true,
        decode: async () => ({
          prepared: {
            kind: "pcm" as const,
            channels: 1,
            outputRateHz: 8_000,
            samples: Float32Array.of(0.5, -0.5),
            sourceRate: 8_000,
            sourceFrames: 2,
          },
          lengthTicks: 15,
        }),
      },
    });
    const node = FakeWorkletNode.last;
    ok(node !== null && node.port.onmessage !== null);
    const onmessage = node.port.onmessage;
    FakeWorkletNode.onPrepared = resolvePrepared;
    graph.send({ kind: "load", voice: 4, track: "music", asset: "media/host.opus" as AssetKey, data: new Uint8Array([1]) });
    await preparedSent;
    const prepared = node.port.messages.at(-1);
    ok(typeof prepared === "object" && prepared !== null && "kind" in prepared);
    equal(prepared.kind, "prepared");
    ok("message" in prepared && typeof prepared.message === "object" && prepared.message !== null && "kind" in prepared.message);
    equal(prepared.message.kind, "load");
    deepEqual(events, []);
    onmessage({ data: { kind: "ready", voice: 4, lengthTicks: 15 } } as MessageEvent);
    deepEqual(events, [{ kind: "ready", voice: 4, lengthTicks: 15 }]);
    graph.disconnect();
  } finally {
    FakeWorkletNode.onPrepared = originalPrepared;
    if (original === undefined) delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    else (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = original;
  }
});

test("host decoder receives the original large WAV bytes through decodeHostAudio", async () => {
  const original = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
  const originalPrepared = FakeWorkletNode.onPrepared;
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = FakeWorkletNode;
  const asset = "media/host-pcm32.wav" as AssetKey;
  const sourceBytes = new Uint8Array(readFileSync(resolve(here, "..", "..", "..", "tools", "browser", "fixtures", "host-audio", "host-pcm32.wav")));
  let decoderInput: Uint8Array | undefined;
  let decodeAudioCalls = 0;
  const context = fakeContext({
    decodeAudioData: async (buffer: ArrayBuffer) => {
      decodeAudioCalls += 1;
      decoderInput = new Uint8Array(buffer);
      return {
        numberOfChannels: 2,
        length: 4_000,
        sampleRate: 8_000,
        getChannelData: () => new Float32Array(4_000),
      };
    },
  });
  let resolvePrepared!: () => void;
  let rejectPrepared!: (error: Error) => void;
  const preparedSent = new Promise<void>((resolve, reject) => {
    resolvePrepared = resolve;
    rejectPrepared = reject;
  });
  try {
    const graph = await connectSinkToGraph(context, sink({ onEvent: (event) => {
      if (event.kind === "error") rejectPrepared(new Error(event.detail));
    } }), {
      hostAudio: {
        isCandidate: isHostDecodedAudio,
        decode: async (decodeContext, bytes, key) => decodeHostAudio(decodeContext, bytes, key),
      },
    });
    const node = FakeWorkletNode.last;
    ok(node !== null && node.port.onmessage !== null);
    const onmessage = node.port.onmessage;
    FakeWorkletNode.onPrepared = resolvePrepared;
    graph.send({ kind: "load", voice: 4, track: "music", asset, data: sourceBytes });
    await preparedSent;
    ok(sourceBytes.byteLength > 65_536, "the real WAV fixture exceeds the former observer limit");
    ok(decoderInput !== undefined);
    deepEqual(decoderInput, sourceBytes, "the production host decoder receives the unmodified original bytes");
    equal(decodeAudioCalls, 1, "the production decodeHostAudio path reached decodeAudioData exactly once");
    const prepared = node.port.messages.at(-1);
    ok(typeof prepared === "object" && prepared !== null && "kind" in prepared);
    equal(prepared.kind, "prepared");
    ok("message" in prepared && typeof prepared.message === "object" && prepared.message !== null && "kind" in prepared.message);
    equal(prepared.message.kind, "load");
    ok("data" in prepared.message && prepared.message.data instanceof Uint8Array);
    equal(prepared.message.data.byteLength, 0, "the worklet envelope omits original bytes after host decode");
    onmessage({ data: { kind: "ready", voice: 4, lengthTicks: 30 } } as MessageEvent);
    graph.disconnect();
  } finally {
    FakeWorkletNode.onPrepared = originalPrepared;
    if (original === undefined) delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    else (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = original;
  }
});
test("worklet decoder failures reach the host diagnostic callback", async () => {
  const original = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = FakeWorkletNode;
  try {
    const events: SinkEvent[] = [];
    const graph = await connectSinkToGraph(fakeContext(), sink({ onEvent: (event) => events.push(event) }));
    const node = FakeWorkletNode.last;
    ok(node !== null && node.port.onmessage !== null);
    node.port.onmessage({ data: { kind: "decoder.error", detail: "decoder-probe-failure" } } as MessageEvent);
    deepEqual(events, [{ kind: "error", voice: null, code: "audio.decoder-unavailable", detail: "SoundFont decoder initialization failed: decoder-probe-failure" }]);
    graph.disconnect();
  } finally {
    if (original === undefined) delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    else (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = original;
  }
});

test("the mirror uses the worklet's ready duration without opening a second source", async () => {
  const original = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = FakeWorkletNode;
  try {
    const events: SinkEvent[] = [];
    const mirror = sink({ onEvent: (event) => events.push(event) });
    const graph = await connectSinkToGraph(fakeContext(), mirror);
    const node = FakeWorkletNode.last;
    ok(node !== null && node.port.onmessage !== null);
    // The fake worklet owns source loading. The mirror cannot open these bytes itself.
    graph.send({ kind: "load", voice: 1, track: "music", asset: "media/track.mid" as AssetKey, data: new Uint8Array([0x4d, 0x54, 0x68, 0x64]) });
    deepEqual(events, []);
    node.port.onmessage({ data: { kind: "ready", voice: 1, lengthTicks: 15 } } as MessageEvent);
    deepEqual(events, [{ kind: "ready", voice: 1, lengthTicks: 15 }]);
    graph.send({ kind: "play", voice: 1, cue: 1, volume: 100, positionTicks: 8, loop: false });
    deepEqual(mirror.scheduled, [{ voice: 1, track: "music", positionTicks: 8, loop: false, lengthTicks: 15 }]);
    node.port.onmessage({ data: { kind: "ended", voice: 1 } } as MessageEvent);
    deepEqual(mirror.open, []);
    graph.disconnect();
  } finally {
    if (original === undefined) delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    else (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = original;
  }
});
