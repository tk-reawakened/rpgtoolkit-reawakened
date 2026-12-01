import type { Result } from "../result.ts";
import { decodeFlac, detectFlac } from "./flac.ts";
import { decodeMp3PlaybackInfo, detectMp3, type Mp3PlaybackInfo } from "./mp3.ts";
import { AUDIO_OPUS_ID, AUDIO_VORBIS_ID, type AudioInfo } from "./model.ts";
import { oggPlaybackInfo as decodeOggPlaybackInfo, type OggPlaybackInfo } from "./ogg.ts";
import { detectOpus } from "./opus.ts";
import { detectVorbis } from "./vorbis.ts";
import { decodeWav, detectWav } from "./wav.ts";

/** Playback-only metadata, kept separate from the stable five-field AudioInfo contract. */
export type AudioPlaybackInfo = {
  readonly info: AudioInfo;
  readonly encodedFrames: number;
  readonly leadingDelayFrames: number;
  readonly trailingPaddingFrames: number;
  /** Source samples from an excluded MP3 information frame the host decoder may retain. */
  readonly retainedInfoFrameSamples: number;
};

function noLeadingDelay(result: Result<AudioInfo>): Result<AudioPlaybackInfo> {
  if (!result.ok) return result;
  const sampleRateHz = result.value.sampleRateHz;
  const encodedFrames = result.value.lengthTicks === null || sampleRateHz === null
    ? 0
    : Math.round(result.value.lengthTicks * sampleRateHz / 60);
  return {
    ok: true,
    value: { info: result.value, encodedFrames, leadingDelayFrames: 0, trailingPaddingFrames: 0, retainedInfoFrameSamples: 0 },
    warnings: result.warnings,
  };
}

function mp3PlaybackInfo(result: Result<Mp3PlaybackInfo>): Result<AudioPlaybackInfo> {
  if (!result.ok) return result;
  return { ok: true, value: result.value, warnings: result.warnings };
}

function oggPlaybackInfo(result: Result<OggPlaybackInfo>): Result<AudioPlaybackInfo> {
  if (!result.ok) return result;
  return { ok: true, value: result.value, warnings: result.warnings };
}

/** Decode validated codec timing metadata without changing AudioInfo or decoding audio samples in the core. */
export function decodeAudioPlaybackInfo(bytes: Uint8Array): Result<AudioPlaybackInfo> | null {
  const header = bytes.subarray(0, 64);
  if (detectOpus(header)) return oggPlaybackInfo(decodeOggPlaybackInfo(bytes, "opus", AUDIO_OPUS_ID));
  if (detectVorbis(header)) return oggPlaybackInfo(decodeOggPlaybackInfo(bytes, "vorbis", AUDIO_VORBIS_ID));
  if (detectMp3(header)) return mp3PlaybackInfo(decodeMp3PlaybackInfo(bytes));
  if (detectFlac(header)) return noLeadingDelay(decodeFlac(bytes));
  if (detectWav(header)) return noLeadingDelay(decodeWav(bytes));
  return null;
}
