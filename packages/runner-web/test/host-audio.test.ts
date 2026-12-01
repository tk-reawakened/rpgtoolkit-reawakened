import { deepEqual, equal, ok, rejects, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { decodeAudioPlaybackInfo, type AssetKey, type AudioInfo } from "@tk-reawakened/core";
import { PcmSink, type SinkEvent } from "../src/audio-sink.ts";
import { decodeHostAudio, HostAudioDecodeError, isHostDecodedAudio, prepareHostDecodedAudio } from "../src/host-audio.ts";

const here = dirname(fileURLToPath(import.meta.url));
const audioFiles = resolve(here, "..", "..", "core", "test", "fixtures", "audio", "files");
const packagedAudioFiles = resolve(here, "..", "..", "..", "tools", "browser", "fixtures", "host-audio");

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
  return { info, encodedFrames, leadingDelayFrames, trailingPaddingFrames, mp3Audio: null };
}
function overdeclaredFlacSampleCount(): Uint8Array {
  const bytes = new Uint8Array(readFileSync(join(packagedAudioFiles, "host-flac.flac")));
  for (let offset = 4; offset + 4 <= bytes.length;) {
    const type = (bytes[offset] ?? 0) & 0x7f;
    const size = ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (offset + 4 + size > bytes.length) throw new Error("invalid packaged FLAC fixture metadata");
    if (type === 0) {
      if (size !== 34) throw new Error("packaged FLAC fixture has invalid STREAMINFO");
      const sampleCountOffset = offset + 4 + 13;
      const sampleCount = 1_000_000n;
      bytes[sampleCountOffset] = ((bytes[sampleCountOffset] ?? 0) & 0xf0) | Number((sampleCount >> 32n) & 0x0fn);
      for (let index = 1; index < 5; index += 1) {
        bytes[sampleCountOffset + index] = Number((sampleCount >> BigInt((4 - index) * 8)) & 0xffn);
      }
      return bytes;
    }
    offset += 4 + size;
  }
  throw new Error("packaged FLAC fixture has no STREAMINFO block");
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
test("host decoding rejects a FLAC header duration that greatly exceeds the decoded frames", async () => {
  const bytes = overdeclaredFlacSampleCount();
  const playbackInfo = decodeAudioPlaybackInfo(bytes);
  if (playbackInfo === null || !playbackInfo.ok) {
    throw new Error("overdeclared FLAC should remain recognizable as audio metadata");
  }
  const { info } = playbackInfo.value;
  const sampleRateHz = info.sampleRateHz;
  const channels = info.channels;
  if (sampleRateHz === null || channels === null) throw new Error("packaged FLAC should declare a sample rate and channel count");
  const shortDecode = decoded(
    Array.from({ length: channels }, () => new Float32Array(8)),
    sampleRateHz,
  );
  const context = {
    sampleRate: sampleRateHz,
    decodeAudioData: async () => shortDecode,
  } as unknown as AudioContext;
  await rejects(
    decodeHostAudio(context, bytes, "media/overdeclared.flac" as AssetKey),
    (error: unknown) => error instanceof HostAudioDecodeError
      && error.code === "format.unsupported"
      && /header duration and codec trim allow/.test(error.message),
  );
});

/** MPEG-1 Layer III at 32 kHz/128 kbit/s. */
function mp3Frames(frames: number): Uint8Array {
  const frameBytes = 576;
  const bytes = new Uint8Array(frames * frameBytes);
  for (let index = 0; index < frames; index += 1) bytes.set([0xff, 0xfb, 0x98, 0x00], index * frameBytes);
  return bytes;
}

function mp3WithInfo(frames: number, counts: "omitted" | "zero-bytes" | "bytes" | "frames", delay: number, padding: number): Uint8Array {
  const bytes = mp3Frames(frames + 1);
  const xing = 36;
  bytes.set([0x49, 0x6e, 0x66, 0x6f], xing); // "Info"
  const view = new DataView(bytes.buffer);
  let lame = xing + 8;
  if (counts !== "omitted") {
    bytes[xing + 7] = counts === "frames" ? 1 : 2;
    view.setUint32(lame, counts === "bytes" ? bytes.length : counts === "frames" ? frames : 0);
    lame += 4;
  }
  bytes.set([0x4c, 0x41, 0x4d, 0x45], lame); // "LAME"
  bytes[lame + 21] = delay >> 4;
  bytes[lame + 22] = ((delay & 15) << 4) | (padding >> 8);
  bytes[lame + 23] = padding & 255;
  return bytes;
}

function id3Wrapped(frames: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(10 + frames.length + 128);
  bytes.set([0x49, 0x44, 0x33, 4], 0); // empty ID3v2.4
  bytes.set(frames, 10);
  bytes.set([0x54, 0x41, 0x47], 10 + frames.length); // trailing ID3v1
  return bytes;
}

test("MP3 host decode receives only MPEG audio frames after a recognized metadata frame", async () => {
  const variants = (["omitted", "zero-bytes", "bytes", "frames"] as const)
    .map((counts) => mp3WithInfo(10, counts, 900, 277));
  const vbri = mp3Frames(11);
  vbri.set([0x56, 0x42, 0x52, 0x49, 0, 1], 36); // VBRI version 1
  const vbriView = new DataView(vbri.buffer);
  vbriView.setUint32(46, vbri.length);
  vbriView.setUint32(50, 10);
  for (const frames of [...variants, vbri]) {
    frames[576 + 100] = 0x42; // keep opaque MPEG audio bytes unchanged
    const bytes = id3Wrapped(frames);
    const original = bytes.slice();
    const playback = decodeAudioPlaybackInfo(bytes);
    if (playback === null || !playback.ok) throw new Error("expected MP3 metadata");
    equal(playback.value.encodedFrames, 11_520);
    deepEqual(playback.value.mp3Audio, { startByte: 586, endByte: bytes.length - 128, frameCount: 10, hasEncoderTrim: frames !== vbri });
    let calls = 0;
    const context = {
      sampleRate: 32_000,
      decodeAudioData(input: ArrayBuffer) {
        calls += 1;
        deepEqual(new Uint8Array(input), frames.subarray(576));
        return Promise.resolve(decoded([new Float32Array(11_520), new Float32Array(11_520)], 32_000));
      },
    } as BaseAudioContext;
    const result = await decodeHostAudio(context, bytes, "media/tagged.mp3" as AssetKey);
    equal(calls, 1);
    equal(result?.lengthTicks, playback.value.info.lengthTicks);
    deepEqual(bytes, original);
  }
});

test("ordinary MP3 and an unrecognized VBRI marker pass the complete original bytes to the host", async () => {
  for (const marker of [[], [0x56, 0x42, 0x52, 0x49, 0, 2]]) {
    const frames = mp3Frames(10);
    frames.set(marker, 36); // VBRI v2 is not a recognized information frame
    const bytes = id3Wrapped(frames);
    let calls = 0;
    const context = {
      sampleRate: 32_000,
      decodeAudioData(input: ArrayBuffer) {
        calls += 1;
        deepEqual(new Uint8Array(input), bytes);
        return Promise.resolve(decoded([new Float32Array(11_520), new Float32Array(11_520)], 32_000));
      },
    } as BaseAudioContext;
    equal((await decodeHostAudio(context, bytes, "media/normal.mp3" as AssetKey))?.lengthTicks, 22);
    equal(calls, 1);
  }
});

test("bare MPEG decode applies encoder trim and compensates only missing host decoder delay", () => {
  const rate = 32_000;
  const rawFrames = 11_520;
  const decoderDelay = 529;
  const encoderDelay = 900;
  // 277 is the FFmpeg length-ambiguity counterexample; 720 exercises tail trim beyond decoder delay.
  for (const [encoderPadding, musicFrames] of [[277, 10_091], [720, 9_900]] as const) {
    const playback = decodeAudioPlaybackInfo(mp3WithInfo(10, "omitted", encoderDelay, encoderPadding));
    if (playback === null || !playback.ok) throw new Error("expected MP3 metadata");
    const first = [0.13543136417865753, 0.18053625524044037] as const;
    const last = [-0.08069625496864319, -0.14890296757221222] as const;
    for (const removed of [0, decoderDelay]) {
      const musicStart = encoderDelay + decoderDelay - removed;
      const musicEnd = musicStart + musicFrames;
      const channels = first.map((sample, channel) => {
        const pcm = new Float32Array(rawFrames - removed);
        pcm.fill(-0.75, 0, musicStart);
        pcm.fill(0.75, musicEnd);
        pcm[musicStart] = sample;
        pcm[musicEnd - 1] = last[channel]!;
        return pcm;
      });
      const prepared = prepareHostDecodedAudio(decoded(channels, rate), playback.value, rate);
      const { samples } = prepared.prepared;
      equal(prepared.lengthTicks, 19);
      equal(samples.length / 2, 10_133);
      deepEqual([...samples.subarray(0, 2)], first, "first stereo music frame");
      deepEqual([...samples.subarray((musicFrames - 1) * 2, musicFrames * 2)], last, "last stereo music frame");
      ok(samples.subarray(musicFrames * 2).every((sample) => sample === 0), "only the fitted tail is padded");
    }
  }
});

test("normalized MP3 rejects the former retained frame and an implausibly short raw decode", () => {
  const playback = decodeAudioPlaybackInfo(mp3WithInfo(10, "omitted", 900, 277));
  if (playback === null || !playback.ok) throw new Error("expected MP3 metadata");
  const channelData = (frames: number): AudioBuffer => decoded([new Float32Array(frames), new Float32Array(frames)], 32_000);
  for (const invalid of [12_672, 11_522, 10_989]) {
    throws(
      () => prepareHostDecodedAudio(channelData(invalid), playback.value, 32_000),
      (error: unknown) => error instanceof HostAudioDecodeError && error.code === "format.unsupported",
    );
  }
  for (const rounded of [11_521, 10_990]) {
    equal(prepareHostDecodedAudio(channelData(rounded), playback.value, 32_000).lengthTicks, 19);
  }
});

test("MP3 trim rounds a fractional source boundary to the nearest mixer frame", () => {
  const playback = decodeAudioPlaybackInfo(mp3WithInfo(10, "omitted", 900, 277));
  if (playback === null || !playback.ok) throw new Error("expected MP3 metadata");
  const left = new Float32Array(17_280);
  const right = new Float32Array(left.length);
  // (900 + 529) * 48,000 / 32,000 = 2,143.5.
  left[2_143] = -0.5;
  right[2_143] = 0.5;
  left[2_144] = 0.25;
  right[2_144] = -0.25;
  const prepared = prepareHostDecodedAudio(decoded([left, right], 48_000), playback.value, 48_000);
  deepEqual([...prepared.prepared.samples.subarray(0, 2)], [0.25, -0.25]);
});

test("a normalized single untagged MPEG frame uses a probe copy but does not play its samples", async () => {
  const bytes = mp3Frames(2);
  bytes.set([0x49, 0x6e, 0x66, 0x6f], 36);
  bytes[576 + 100] = 0x43;
  const authored = bytes.subarray(576);
  const context = {
    sampleRate: 32_000,
    decodeAudioData(input: ArrayBuffer) {
      const received = new Uint8Array(input);
      equal(received.length, authored.length * 2);
      deepEqual(received.subarray(0, authored.length), authored);
      deepEqual(received.subarray(authored.length), authored);
      // The host already removed 529 decoder-delay samples, leaving 623 original samples and the probe.
      const left = new Float32Array(2 * 1_152 - 529);
      const right = new Float32Array(left.length);
      left[0] = 0.25;
      right[0] = -0.25;
      left[622] = 0.5;
      right[622] = -0.5;
      left.fill(-0.75, 623);
      right.fill(0.75, 623);
      return Promise.resolve(decoded([left, right], 32_000));
    },
  } as BaseAudioContext;
  const result = await decodeHostAudio(context, bytes, "media/single.mp3" as AssetKey);
  if (result === null) throw new Error("expected normalized MP3 playback");
  equal(result.lengthTicks, 2);
  const { samples } = result.prepared;
  deepEqual([...samples.subarray(0, 2)], [0.25, -0.25]);
  deepEqual([...samples.subarray(622 * 2, 623 * 2)], [0.5, -0.5]);
  ok(samples.subarray(623 * 2).every((sample) => sample === 0));
});

test("one-frame MP3 resampling never interpolates into the probe samples", () => {
  const playback = decodeAudioPlaybackInfo(mp3WithInfo(1, "omitted", 112, 0));
  if (playback === null || !playback.ok) throw new Error("expected MP3 metadata");
  const left = new Float32Array(2_304);
  const right = new Float32Array(left.length);
  left[641] = 0.25;
  right[641] = -0.25;
  left[642] = 0.75;
  right[642] = -0.75;
  left[1_151] = 0.5;
  right[1_151] = -0.5;
  left.fill(-0.75, 1_152);
  right.fill(0.75, 1_152);
  const result = prepareHostDecodedAudio(decoded([left, right], 32_000), playback.value, 64_000);
  const { samples } = result.prepared;
  equal(result.lengthTicks, 2);
  equal(samples.length / 2, 2_133);
  deepEqual([...samples.subarray(0, 4)], [0.25, -0.25, 0.5, -0.5]);
  deepEqual([...samples.subarray(1_020 * 2, 1_022 * 2)], [0.5, -0.5, 0.5, -0.5]);
  ok(samples.subarray(1_022 * 2).every((sample) => sample === 0));
});
