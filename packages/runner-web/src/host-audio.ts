import { AUDIO_PLUGIN, decodeAudioPlaybackInfo, type AssetKey, type AudioPlaybackInfo } from "@tk-reawakened/core";
import type { PreparedPcm } from "@tk-reawakened/synth";

const HOST_DECODE_FORMATS: Record<string, true> = {
  "audio.opus": true,
  "audio.vorbis": true,
  "audio.mp3": true,
  "audio.flac": true,
};
const HEADER_BYTES = 64;
const TICKS_PER_SECOND = 60;
const MP3_DECODER_DELAY_SAMPLES = 529;

type DecodedAudio = Pick<AudioBuffer, "numberOfChannels" | "length" | "sampleRate" | "getChannelData">;

export type HostDecodedAudio = {
  readonly prepared: PreparedPcm;
  readonly lengthTicks: number | null;
};

export class HostAudioDecodeError extends Error {
  readonly code: "format.malformed" | "format.unsupported";

  constructor(code: "format.malformed" | "format.unsupported", message: string) {
    super(message);
    this.code = code;
    this.name = "HostAudioDecodeError";
  }
}

function tag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
}

function u16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function u32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16) | ((bytes[offset + 3] ?? 0) << 24)) >>> 0;
}

/** Only the WAV forms rejected by the existing PCM source are sent through the host decoder. */
function needsHostWav(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || tag(bytes, 0) !== "RIFF" || tag(bytes, 8) !== "WAVE") return false;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = u32(bytes, offset + 4);
    const body = offset + 8;
    if (size > bytes.length - body) return false;
    if (tag(bytes, offset) === "fmt ") {
      if (size < 16) return false;
      const format = u16(bytes, body);
      const bits = u16(bytes, body + 14);
      if (format === 1) return bits === 24 || bits === 32;
      if (format === 3) return bits === 32;
      if (format === 0xfffe && size >= 40) {
        const subtype = u16(bytes, body + 24);
        const guidTail = u32(bytes, body + 28) === 0x0010_0000 && u32(bytes, body + 32) === 0xaa00_0080 && u32(bytes, body + 36) === 0x719b_3800;
        return guidTail && ((subtype === 1 && (bits === 24 || bits === 32)) || (subtype === 3 && bits === 32));
      }
      return false;
    }
    offset = body + size + (size & 1);
  }
  return false;
}

function candidateDecoder(bytes: Uint8Array, key: AssetKey) {
  const header = bytes.subarray(0, HEADER_BYTES);
  const extension = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  const decoders = AUDIO_PLUGIN.decoders ?? [];
  const candidates = decoders.filter((decoder) => decoder.id !== "audio.midi" && decoder.detect(header));
  const decoder = candidates.find((item) => item.extensions.includes(extension)) ?? candidates[0];
  if (decoder === undefined || (decoder.id !== "audio.wav" && HOST_DECODE_FORMATS[decoder.id] !== true)) return null;
  if (decoder.id === "audio.wav" && !needsHostWav(bytes)) return null;
  return decoder.id;
}

function decoderFor(bytes: Uint8Array, key: AssetKey): AudioPlaybackInfo | null {
  if (candidateDecoder(bytes, key) === null) return null;
  const result = decodeAudioPlaybackInfo(bytes);
  if (result === null) throw new HostAudioDecodeError("format.malformed", "recognized audio header has no playback metadata decoder");
  if (!result.ok) throw new HostAudioDecodeError("format.malformed", result.error.message);
  return result.value;
}

/** Whether bytes belong to a supported host-decoded format; legacy PCM WAV and MIDI stay on their existing sources. */
export function isHostDecodedAudio(bytes: Uint8Array, key: AssetKey): boolean {
  return candidateDecoder(bytes, key) !== null;
}

/** Compare host lengths before rounding to the playback tick duration. */
function retainedLeadingSamples(decodedLength: number, playback: AudioPlaybackInfo, outputFrames: (samples: number) => number): number {
  const { encodedFrames, leadingDelayFrames, trailingPaddingFrames } = playback;
  if (encodedFrames <= 0 || leadingDelayFrames === 0) return 0;
  const distance = (samples: number): number => Math.min(
    Math.abs(decodedLength - outputFrames(samples)),
    Math.abs(decodedLength - outputFrames(samples - trailingPaddingFrames)),
  );
  return distance(encodedFrames) < distance(encodedFrames - leadingDelayFrames) ? leadingDelayFrames : 0;
}

/**
 * Remove recorded leading samples only when the decoded frame count supports it, then fit the samples to the header's
 * 60 Hz duration. Short buffers receive tail silence; excess tail is discarded.
 */
export function prepareHostDecodedAudio(decoded: DecodedAudio, playback: AudioPlaybackInfo, outputRateHz: number): HostDecodedAudio {
  const { info, mp3Audio, encodedFrames, leadingDelayFrames, trailingPaddingFrames } = playback;
  const sourceRate = info.sampleRateHz ?? outputRateHz;
  const probeOneFrame = mp3Audio?.frameCount === 1;
  const decodeRate = probeOneFrame ? sourceRate : outputRateHz;
  const channels = info.channels;
  if (channels !== 1 && channels !== 2 || decoded.numberOfChannels !== channels) {
    throw new HostAudioDecodeError("format.unsupported", `host decoder returned ${decoded.numberOfChannels} channels; header requires ${String(channels)}`);
  }
  if (decoded.sampleRate !== decodeRate || !Number.isSafeInteger(outputRateHz) || outputRateHz <= 0) {
    throw new HostAudioDecodeError("format.unsupported", `host decoder returned ${decoded.sampleRate} Hz; decode requires ${decodeRate} Hz`);
  }
  const lengthTicks = info.lengthTicks;
  const expectedFrames = lengthTicks === null
    ? decoded.length
    : Math.max(1, Math.floor((lengthTicks * outputRateHz + TICKS_PER_SECOND / 2) / TICKS_PER_SECOND));
  if (!Number.isSafeInteger(expectedFrames) || expectedFrames < 0) {
    throw new HostAudioDecodeError("format.unsupported", "decoded audio length is outside the exact integer range");
  }
  const outputFrames = (sourceFrames: number): number => Math.floor(sourceFrames * outputRateHz / sourceRate);
  let leadingFrame = 0;
  let endFrame = decoded.length;
  if (mp3Audio !== null) {
    const mp3DecodedFrame = (sourceFrame: number): number => Math.round(sourceFrame * decodeRate / sourceRate);
    const suppliedFrames = probeOneFrame ? encodedFrames * 2 : encodedFrames;
    const fullLengthDelta = Math.abs(decoded.length - mp3DecodedFrame(suppliedFrames));
    const reducedLengthDelta = Math.abs(decoded.length - mp3DecodedFrame(suppliedFrames - MP3_DECODER_DELAY_SAMPLES));
    if (!Number.isSafeInteger(decoded.length) || Math.min(fullLengthDelta, reducedLengthDelta) > 1) {
      throw new HostAudioDecodeError("format.unsupported", `host decoder returned ${decoded.length} frames for ${suppliedFrames} MPEG samples at ${sourceRate} Hz`);
    }
    const removedDecoderDelay = reducedLengthDelta < fullLengthDelta ? MP3_DECODER_DELAY_SAMPLES : 0;
    if (mp3Audio.hasEncoderTrim) {
      leadingFrame = mp3DecodedFrame(leadingDelayFrames + MP3_DECODER_DELAY_SAMPLES - removedDecoderDelay);
    }
    if (mp3Audio.hasEncoderTrim || probeOneFrame) {
      const trailingTrim = mp3Audio.hasEncoderTrim ? Math.max(0, trailingPaddingFrames - MP3_DECODER_DELAY_SAMPLES) : 0;
      endFrame = Math.min(decoded.length, mp3DecodedFrame(encodedFrames - removedDecoderDelay - trailingTrim));
    }
  } else if (lengthTicks !== null) {
    const toleranceFrames = Math.ceil(outputRateHz / TICKS_PER_SECOND);
    const trimFrames = Math.ceil((leadingDelayFrames + trailingPaddingFrames) * outputRateHz / sourceRate);
    const decoderDelayFrames = info.format === "audio.mp3" ? MP3_DECODER_DELAY_SAMPLES : 0;
    const decoderDelay = Math.ceil(decoderDelayFrames * outputRateHz / sourceRate);
    const minimumFrames = Math.max(0, expectedFrames - toleranceFrames - decoderDelay);
    const maximumFrames = expectedFrames + toleranceFrames + trimFrames;
    if (!Number.isSafeInteger(decoded.length) || decoded.length < minimumFrames || decoded.length > maximumFrames) {
      throw new HostAudioDecodeError(
        "format.unsupported",
        `host decoder returned ${decoded.length} frames; header duration and codec trim allow ${minimumFrames}..${maximumFrames}`,
      );
    }
  }
  if (mp3Audio === null) leadingFrame = outputFrames(retainedLeadingSamples(decoded.length, playback, outputFrames));
  if (expectedFrames * channels > 0x7fff_ffff) {
    throw new HostAudioDecodeError("format.unsupported", "decoded audio exceeds the host PCM allocation limit");
  }
  const samples = new Float32Array(expectedFrames * channels);
  const available = Math.max(0, endFrame - leadingFrame);
  const left = decoded.getChannelData(0);
  const right = channels === 2 ? decoded.getChannelData(1) : left;
  if (decodeRate === outputRateHz) {
    const frames = Math.min(expectedFrames, available);
    for (let frame = 0; frame < frames; frame += 1) {
      const sourceFrame = frame + leadingFrame;
      samples[frame * channels] = left[sourceFrame] ?? 0;
      if (channels === 2) samples[frame * 2 + 1] = right[sourceFrame] ?? 0;
    }
  } else {
    // Only the bounded one-frame probe path is decoded at a different rate. Interpolate within the authored span.
    const frames = Math.min(expectedFrames, Math.round(available * outputRateHz / decodeRate));
    for (let frame = 0; frame < frames; frame += 1) {
      const position = frame * decodeRate / outputRateHz;
      const before = Math.floor(position);
      const fraction = position - before;
      const a = leadingFrame + before;
      const b = Math.min(a + 1, endFrame - 1);
      const leftSample = left[a] ?? 0;
      samples[frame * channels] = leftSample + ((left[b] ?? 0) - leftSample) * fraction;
      if (channels === 2) {
        const rightSample = right[a] ?? 0;
        samples[frame * 2 + 1] = rightSample + ((right[b] ?? 0) - rightSample) * fraction;
      }
    }
  }
  const sourceFrames = lengthTicks === null
    ? Math.max(1, Math.floor(decoded.length * sourceRate / outputRateHz))
    : Math.max(1, Math.floor((lengthTicks * sourceRate + TICKS_PER_SECOND / 2) / TICKS_PER_SECOND));
  return {
    prepared: { kind: "pcm", channels, outputRateHz, samples, sourceRate, sourceFrames },
    lengthTicks,
  };
}

/** Decode original audio payload bytes with the host AudioContext and prepare them for the existing PCM voice. */
export async function decodeHostAudio(context: BaseAudioContext, bytes: Uint8Array, key: AssetKey): Promise<HostDecodedAudio | null> {
  const info = decoderFor(bytes, key);
  if (info === null) return null;
  try {
    const span = info.mp3Audio;
    const audioBytes = span === null ? bytes : bytes.subarray(span.startByte, span.endByte);
    let input: Uint8Array<ArrayBuffer>;
    if (span?.frameCount === 1) {
      // Some demuxers require two consecutive MPEG headers. The copy is never played.
      input = new Uint8Array(audioBytes.length * 2);
      input.set(audioBytes);
      input.set(audioBytes, audioBytes.length);
    } else {
      input = new Uint8Array(audioBytes);
    }
    const sourceRate = info.info.sampleRateHz;
    // A native-rate decode prevents the host resampler from reading into the duplicate before we can crop it.
    const decodeContext = span?.frameCount === 1 && sourceRate !== null && sourceRate !== context.sampleRate
      ? new OfflineAudioContext(1, 1, sourceRate)
      : context;
    const audio = await decodeContext.decodeAudioData(input.buffer);
    return prepareHostDecodedAudio(audio, info, context.sampleRate);
  } catch (error) {
    if (error instanceof HostAudioDecodeError) throw error;
    throw new HostAudioDecodeError("format.unsupported", error instanceof Error ? error.message : String(error));
  }
}
