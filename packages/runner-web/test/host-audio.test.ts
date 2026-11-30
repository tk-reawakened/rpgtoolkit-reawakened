import { deepEqual, equal, ok, rejects, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type { AssetKey, AudioInfo } from "@tk-reawakened/core";
import { PcmSink, type SinkEvent } from "../src/audio-sink.ts";
import { decodeHostAudio, HostAudioDecodeError, isHostDecodedAudio, prepareHostDecodedAudio } from "../src/host-audio.ts";

const here = dirname(fileURLToPath(import.meta.url));
const audioFiles = resolve(here, "..", "..", "core", "test", "fixtures", "audio", "files");

function wav(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(audioFiles, name)));
}

function decoded(channels: readonly Float32Array[], sampleRate: number): AudioBuffer {
  return {
    numberOfChannels: channels.length,
    length: channels[0]?.length ?? 0,
    sampleRate,
    getChannelData: (channel) => channels[channel] ?? new Float32Array(0),
  } as AudioBuffer;
}

function highDepthWav(): Uint8Array {
  const bytes = new Uint8Array(47);
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70], 0);
  view.setUint32(4, 39, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8_000, true);
  view.setUint32(28, 24_000, true);
  view.setUint16(32, 3, true);
  view.setUint16(34, 24, true);
  bytes.set([100, 97, 116, 97], 36);
  view.setUint32(40, 3, true);
  return bytes;
}

function playback(info: AudioInfo, encodedFrames: number, leadingDelayFrames = 0, trailingPaddingFrames = 0) {
  return { info, encodedFrames, leadingDelayFrames, trailingPaddingFrames };
}

test("host decoding is selected only for compressed media and unsupported WAV sample depths", () => {
  ok(isHostDecodedAudio(highDepthWav(), "media/extended.wav" as AssetKey));
  equal(isHostDecodedAudio(wav("pcm16-mono-8000.wav"), "media/pcm.wav" as AssetKey), false);
  equal(isHostDecodedAudio(new Uint8Array([0x4d, 0x54, 0x68, 0x64]), "media/song.mid" as AssetKey), false);
});

test("host decoded frames apply recorded leading trim, then fit header ticks", () => {
  const source = Float32Array.from({ length: 2_004 }, (_, frame) => frame / 2_004);
  const result = prepareHostDecodedAudio(decoded([source], 8_000), playback({
    format: "audio.opus",
    lengthTicks: 15,
    sampleRateHz: 8_000,
    channels: 1,
    bank: null,
  }, 2_004, 4), 8_000);

  equal(result.lengthTicks, 15);
  equal(result.prepared.samples.length, 2_000);
  equal(result.prepared.samples[0], source[4]);
  equal(result.prepared.samples[1_999], source[2_003]);
  equal(result.prepared.sourceFrames, 2_000);
  equal(result.prepared.sourceRate, 8_000);
});
test("negative Vorbis origin is dropped before the header tick is padded", () => {
  const source = Float32Array.from({ length: 64 }, (_, frame) => frame / 64);
  const result = prepareHostDecodedAudio(decoded([source], 8_000), playback({
    format: "audio.vorbis",
    lengthTicks: 1,
    sampleRateHz: 8_000,
    channels: 1,
    bank: null,
  }, 64, 16), 8_000);

  equal(result.prepared.samples.length, 133);
  equal(result.prepared.samples[0], source[16]);
  equal(result.prepared.samples[47], source[63]);
  equal(result.prepared.samples[48], 0);
  equal(result.prepared.sourceFrames, 133);
});
test("positive Opus stream origin is not counted as decoded head trim", () => {
  const source = Float32Array.from({ length: 960 }, (_, frame) => frame / 960);
  const result = prepareHostDecodedAudio(decoded([source], 48_000), playback({
    format: "audio.opus",
    lengthTicks: 1,
    sampleRateHz: 48_000,
    channels: 1,
    bank: null,
  }, 960, 312), 48_000);

  equal(result.prepared.samples.length, 800);
  equal(result.prepared.samples[0], source[312]);
  equal(result.prepared.samples[647], source[959]);
  equal(result.prepared.samples[648], 0);
  equal(result.prepared.sourceFrames, 800);
});
test("prepared host audio keeps the PCM sink's ready, loop, and end timing", () => {
  const events: SinkEvent[] = [];
  const sink = new PcmSink({ readAsset: () => null, outputRateHz: 8_000, onEvent: (event) => events.push(event) });
  const info = { format: "audio.opus", lengthTicks: 15, sampleRateHz: 8_000, channels: 1, bank: null };
  const prepared = prepareHostDecodedAudio(decoded([new Float32Array(2_000).fill(0.5)], 8_000), playback(info, 2_000), 8_000);
  const message = { kind: "load", voice: 7, track: "music", asset: "media/song.opus" as AssetKey, data: new Uint8Array() } as const;
  sink.loadPrepared(message, prepared.prepared, prepared.lengthTicks);
  deepEqual(events, [{ kind: "ready", voice: 7, lengthTicks: 15 }]);
  sink.handle({ kind: "play", voice: 7, cue: 1, loop: true, volume: 100, positionTicks: 0 });
  const left = new Float32Array(8_000);
  const right = new Float32Array(8_000);
  sink.render(left, right, left.length);
  ok(PcmSink.energy(left, left.length) > 0);
  equal(sink.open.length, 1);
  equal(sink.scheduled[0]?.lengthTicks, 15);
  sink.handle({ kind: "stop", voice: 7 });
  sink.loadPrepared({ ...message, voice: 8 }, prepared.prepared, prepared.lengthTicks);
  sink.handle({ kind: "play", voice: 8, cue: 2, loop: false, volume: 100, positionTicks: 0 });
  sink.render(left, right, left.length);
  deepEqual(events.filter((event) => event.kind === "ended"), [{ kind: "ended", voice: 8 }]);
});

test("short host decodes pad silence at the tail and preserve stereo channels", () => {
  const left = Float32Array.from([1, 2, 3]);
  const right = Float32Array.from([4, 5, 6]);
  const result = prepareHostDecodedAudio(decoded([left, right], 8_000), playback({
    format: "audio.flac",
    lengthTicks: 1,
    sampleRateHz: 8_000,
    channels: 2,
    bank: null,
  }, 3), 8_000);

  equal(result.prepared.samples.length, 133 * 2);
  deepEqual(Array.from(result.prepared.samples.slice(0, 6)), [1, 4, 2, 5, 3, 6]);
  deepEqual(Array.from(result.prepared.samples.slice(-4)), [0, 0, 0, 0]);
});

test("unknown-length headers keep the decoded buffer length and nullable ready length", () => {
  const result = prepareHostDecodedAudio(decoded([new Float32Array([0.25, -0.25])], 48_000), playback({
    format: "audio.flac",
    lengthTicks: null,
    sampleRateHz: 48_000,
    channels: 1,
    bank: null,
  }, 2), 48_000);

  equal(result.lengthTicks, null);
  equal(result.prepared.sourceFrames, 2);
  deepEqual(Array.from(result.prepared.samples), [0.25, -0.25]);
});

test("host decoder rejects channel or rate mismatches instead of changing the source contract", () => {
  const info = playback({ format: "audio.flac", lengthTicks: 1, sampleRateHz: 8_000, channels: 1, bank: null }, 2);
  throws(() => prepareHostDecodedAudio(decoded([new Float32Array(2), new Float32Array(2)], 8_000), info, 8_000), HostAudioDecodeError);
  throws(() => prepareHostDecodedAudio(decoded([new Float32Array(2)], 44_100), info, 8_000), HostAudioDecodeError);
});
test("host decoder rejection is reported as format.unsupported", async () => {
  const context = {
    sampleRate: 8_000,
    decodeAudioData: async () => { throw new Error("platform cannot decode this WAV"); },
  } as unknown as AudioContext;

  await rejects(
    decodeHostAudio(context, highDepthWav(), "media/extended.wav" as AssetKey),
    (error: unknown) => error instanceof HostAudioDecodeError && error.code === "format.unsupported",
  );
});
