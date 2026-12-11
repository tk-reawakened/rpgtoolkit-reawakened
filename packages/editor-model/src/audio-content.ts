import { detectFlac, detectMidi, detectMp3, detectOpus, detectVorbis, detectWav } from "@tk-reawakened/core";

/** What the audition surface plays today: a WAV or a Standard MIDI File (14.5; 14.16 adds the compressed formats). */
export type AudioContent = "wav" | "midi";

/** Every audio format a project admits and the game plays, judged by its own first bytes. */
export type AdmittedAudioContent = AudioContent | "opus" | "vorbis" | "mp3" | "flac";

/** The built-in audio decoders' magic-header tests, in the header-dispatch order the audio pack registers. */
const AUDIO_CONTENT: readonly (readonly [AdmittedAudioContent, (header: Uint8Array) => boolean])[] = [
  ["midi", detectMidi],
  ["wav", detectWav],
  ["opus", detectOpus],
  ["vorbis", detectVorbis],
  ["mp3", detectMp3],
  ["flac", detectFlac],
];

/**
 * Which admitted audio format these bytes are, by header alone: WAV, MIDI, Ogg Opus, Ogg Vorbis, MP3 or FLAC
 * (`docs/spec/engine/audio-media.md#audio-admission`). The game decides the same way, so a valid FLAC stored as
 * `theme.mp3` is a FLAC and an `.wav` that holds other bytes is not one.
 */
export function admittedAudioContentOf(bytes: Uint8Array): AdmittedAudioContent | null {
  const header = bytes.subarray(0, 64);
  for (const [content, detect] of AUDIO_CONTENT) if (detect(header)) return content;
  return null;
}

/**
 * Whether the bytes are a RIFF/WAVE container or a Standard MIDI File, by header alone. The game decides the same way
 * (`docs/spec/engine/audio-media.md#audio-format-policy`: an extension alone never selects a decoder), so a valid WAV
 * stored as `theme.mp3` plays and an `.wav` that holds other bytes does not.
 */
export function audioContentOf(bytes: Uint8Array): AudioContent | null {
  const content = admittedAudioContentOf(bytes);
  return content === "wav" || content === "midi" ? content : null;
}

/**
 * What a picker accepts besides the extensions it lists. `audio` also offers a file whose extension is not listed when
 * its bytes are one of the admitted audio headers, so a valid sound kept under another logical name can be chosen.
 */
export type AssetContent = "audio";

/** Whether `bytes` satisfy the content rule. */
export function matchesAssetContent(content: AssetContent, bytes: Uint8Array): boolean {
  return content === "audio" && admittedAudioContentOf(bytes) !== null;
}
