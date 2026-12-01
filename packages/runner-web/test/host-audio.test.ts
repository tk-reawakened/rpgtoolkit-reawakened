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
  return { info, encodedFrames, leadingDelayFrames, trailingPaddingFrames, retainedInfoFrameSamples: 0 };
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

function mp3WithLameDelay(frames: number, delay: number, includeByteCount = true): Uint8Array {
  const bytes = mp3Frames(frames + 1);
  const xing = 36;
  bytes.set([0x58, 0x69, 0x6e, 0x67], xing); // "Xing"
  if (includeByteCount) {
    bytes[xing + 7] = 2; // byte count present, no frame count
    new DataView(bytes.buffer).setUint32(xing + 8, bytes.length);
  }
  const lame = xing + (includeByteCount ? 12 : 8);
  bytes.set([0x4c, 0x41, 0x4d, 0x45], lame); // "LAME"
  bytes[lame + 21] = delay >> 4;
  bytes[lame + 22] = (delay & 15) << 4;
  bytes[lame + 23] = 0;
  return bytes;
}

test("host decode accepts the MP3 decoder delay without weakening the shortfall bound", () => {
  const bytes = mp3WithLameDelay(10, 576);
  const playbackInfo = decodeAudioPlaybackInfo(bytes);
  if (playbackInfo === null || !playbackInfo.ok) throw new Error("MP3 fixture should decode its playback metadata");
  equal(playbackInfo.value.info.lengthTicks, 21);
  equal(playbackInfo.value.retainedInfoFrameSamples, 0);
  const channels = playbackInfo.value.info.channels;
  if (channels === null) throw new Error("MP3 fixture should declare channels");
  const channelData = (frames: number): AudioBuffer => decoded(
    Array.from({ length: channels }, () => new Float32Array(frames)),
    48_000,
  );
  // 10 × 1152 encoded frames − 576 Xing delay − 529 decoder delay = 10,415 source frames at 32 kHz ≈ 15,622 at 48 kHz.
  const ffmpegFrames = 15_622;
  const prepared = prepareHostDecodedAudio(channelData(ffmpegFrames), playbackInfo.value, 48_000);
  equal(prepared.prepared.samples.length, 16_800 * channels);
  // 21 ticks round to 16,800 frames; one tick of rounding plus the 529-sample decoder delay is the documented floor.
  throws(
    () => prepareHostDecodedAudio(channelData(15_205), playbackInfo.value, 48_000),
    (error: unknown) => error instanceof HostAudioDecodeError && /header duration and codec trim allow/.test(error.message),
  );
  throws(
    () => prepareHostDecodedAudio(channelData(18_465), playbackInfo.value, 48_000),
    (error: unknown) => error instanceof HostAudioDecodeError && /header duration and codec trim allow/.test(error.message),
  );
});

test("host decode strips only a retained MP3 Info frame and rejects oversized output", () => {
  const bytes = mp3Frames(11);
  bytes.set([0x49, 0x6e, 0x66, 0x6f], 36); // "Info" with no optional counts
  const playbackInfo = decodeAudioPlaybackInfo(bytes);
  if (playbackInfo === null || !playbackInfo.ok) throw new Error("MP3 fixture should decode its playback metadata");
  const { value } = playbackInfo;
  equal(value.info.lengthTicks, 22);
  equal(value.encodedFrames, 10 * 1_152);
  equal(value.retainedInfoFrameSamples, 1_152);

  const outputRate = 48_000;
  const channelData = (frames: number): AudioBuffer => decoded([new Float32Array(frames), new Float32Array(frames)], outputRate);
  const musicFrames = 17_280;
  const fitFrames = 17_600;
  for (const infoFrames of [1_728, 0]) {
    const left = new Float32Array(infoFrames + musicFrames);
    const right = new Float32Array(left.length);
    left.fill(-0.75, 0, infoFrames);
    right.fill(0.75, 0, infoFrames);
    left[infoFrames] = 0.25;
    right[infoFrames] = 0.5;
    left[left.length - 1] = -0.5;
    right[right.length - 1] = -0.25;
    const prepared = prepareHostDecodedAudio(decoded([left, right], outputRate), value, outputRate);
    const { samples } = prepared.prepared;
    equal(prepared.lengthTicks, 22);
    equal(samples.length, fitFrames * 2);
    deepEqual([...samples.subarray(0, 2)], [0.25, 0.5], `first music frame with ${infoFrames} retained Info output frames`);
    deepEqual([...samples.subarray((musicFrames - 1) * 2, musicFrames * 2)], [-0.5, -0.25], `last music frame with ${infoFrames} retained Info output frames`);
    ok(samples.subarray(musicFrames * 2).every((sample) => sample === 0), "only the rounded tick tail is padded");
  }
  // 22 ticks + one tick of rounding + one retained MPEG frame = 20,128 frames.
  equal(prepareHostDecodedAudio(channelData(20_128), value, outputRate).lengthTicks, 22);
  throws(
    () => prepareHostDecodedAudio(channelData(20_129), value, outputRate),
    (error: unknown) => error instanceof HostAudioDecodeError && error.code === "format.unsupported",
  );

  bytes[43] = 2; // An explicitly zero byte count also provides no usable count.
  const zeroByteCount = decodeAudioPlaybackInfo(bytes);
  if (zeroByteCount === null || !zeroByteCount.ok) throw new Error("zero byte count should decode its playback metadata");
  equal(zeroByteCount.value.retainedInfoFrameSamples, 1_152);

  const ordinary = decodeAudioPlaybackInfo(mp3Frames(10));
  if (ordinary === null || !ordinary.ok) throw new Error("ordinary MP3 should decode its playback metadata");
  equal(ordinary.value.info.lengthTicks, value.info.lengthTicks);
  equal(ordinary.value.retainedInfoFrameSamples, 0);
  throws(
    () => prepareHostDecodedAudio(channelData(19_008), ordinary.value, outputRate),
    (error: unknown) => error instanceof HostAudioDecodeError && error.code === "format.unsupported",
  );
});

test("the retained tagged MP3 Info frame does not offset the host's shared decoder discard", () => {
  const rate = 32_000;
  const musicFrames = 10_415;
  const infoFrames = 1_152;
  // Source-rate stereo sentinels from a real FFmpeg paired decode. Changing only the optional byte count yielded
  // 10,415 frames with the count and 11,567 without it, with the music samples bit-identical after dropping 1,152.
  const first = [0.0042245336808264256, 0.18605837225914001];
  const last = [-0.08069625496864319, -0.14890296757221222];
  const reference = [true, false].map((hasCount) => {
    const bytes = mp3WithLameDelay(10, 576, hasCount);
    bytes.set([0x49, 0x6e, 0x66, 0x6f], 36); // "Info"
    const playback = decodeAudioPlaybackInfo(bytes);
    if (playback === null || !playback.ok) throw new Error("tagged MP3 should decode its playback metadata");
    const preroll = hasCount ? 0 : infoFrames;
    equal(playback.value.leadingDelayFrames, 576);
    equal(playback.value.retainedInfoFrameSamples, preroll);
    const channels = first.map((sample, channel) => {
      const pcm = new Float32Array(preroll + musicFrames);
      pcm.fill(-0.75, 0, preroll);
      pcm[preroll] = sample;
      pcm[pcm.length - 1] = last[channel]!;
      return pcm;
    });
    const prepared = prepareHostDecodedAudio(decoded(channels, rate), playback.value, rate);
    const { samples } = prepared.prepared;
    equal(prepared.lengthTicks, 21);
    equal(samples.length / 2, 11_200);
    deepEqual([...samples.subarray(0, 2)], first, "first stereo music frame");
    deepEqual([...samples.subarray((musicFrames - 1) * 2, musicFrames * 2)], last, "last stereo music frame");
    ok(samples.subarray(musicFrames * 2).every((sample) => sample === 0), "only the fitted tail is padded");
    return samples;
  });
  deepEqual(reference[0], reference[1], "both host decodes fit to the same PCM");
});
