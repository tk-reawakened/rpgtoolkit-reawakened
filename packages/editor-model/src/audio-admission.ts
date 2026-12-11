import {
  AUDIO_FLAC_ID,
  AUDIO_MIDI_ID,
  AUDIO_MP3_ID,
  AUDIO_OPUS_ID,
  AUDIO_VORBIS_ID,
  AUDIO_WAV_ID,
  decodeFlac,
  decodeMidi,
  decodeMp3,
  decodeOpus,
  decodeVorbis,
  decodeWav,
  detectFlac,
  detectMidi,
  detectMp3,
  detectOpus,
  detectVorbis,
  detectWav,
  foldPath,
  type AudioInfo,
  type Result,
} from "@tk-reawakened/core";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { reservedFolder, unusableName, type ProjectLayout } from "./reserved-folders.ts";

/**
 * Audio admission (docs/spec/engine/audio-media.md#audio-admission): the editor's one service that brings authored
 * audio into a project without changing it. An admitted file keeps its own name and its own bytes — no transcode,
 * re-encode or resample — and a file the game cannot play is reported and left out, so game data never names a file
 * the project does not hold. `core` reads headers only; it never decodes samples (G3).
 */

/** The specification section this service implements (G7). */
export const AUDIO_ADMISSION_SECTION = "docs/spec/engine/audio-media.md#audio-admission";

/** The import-report note an admitted MP3 carries: its loop is best effort (spec item 4). */
export const MP3_LOOP_BEST_EFFORT = "mp3-loop-best-effort";

/** The note in words for an author, when the audition or player previews an MP3. */
export const MP3_LOOP_BEST_EFFORT_TEXT = "MP3 loops are best effort: the encoder's delay and padding can make the loop seam audible.";

/** A note the import report attaches to an admitted file. */
export type AudioAdmissionNote = typeof MP3_LOOP_BEST_EFFORT;

/** The playable formats admission admits, as the audition and player name them. */
export type AdmittedAudioContent = "wav" | "midi" | "opus" | "vorbis" | "mp3" | "flac";

/** The decoder id each admitted content is read by. */
const CONTENT_BY_DECODER: Readonly<Record<string, AdmittedAudioContent>> = {
  [AUDIO_WAV_ID]: "wav",
  [AUDIO_MIDI_ID]: "midi",
  [AUDIO_OPUS_ID]: "opus",
  [AUDIO_VORBIS_ID]: "vorbis",
  [AUDIO_MP3_ID]: "mp3",
  [AUDIO_FLAC_ID]: "flac",
};

/** What the audition and player need from a file: its admitted content and header facts, or why it cannot play. */
export type AdmittedAudioLookup =
  | { readonly ok: true; readonly content: AdmittedAudioContent; readonly info: AudioInfo }
  | { readonly ok: false; readonly detectedFormat: string | null; readonly message: string };

/**
 * The admitted content of an audio file, judged by its bytes exactly as admission does
 * (`docs/spec/engine/audio-media.md#audio-format-policy`). A file admission would refuse is refused here with the same
 * reason, so audition and the player never disagree with the import report about what the game can play.
 */
export function admittedAudioContentOf(bytes: Uint8Array): AdmittedAudioLookup {
  const decision = classifyAudioAdmission(bytes);
  if (decision.kind === "refused") return { ok: false, detectedFormat: decision.detectedFormat, message: decision.message };
  const content = CONTENT_BY_DECODER[decision.info.format];
  if (content === undefined) {
    return { ok: false, detectedFormat: decision.info.format, message: `${decision.info.format} is not an admitted audio format.` };
  }
  return { ok: true, content, info: decision.info };
}

/** One decoder the admission service uses, in the header-dispatch order the built-in audio pack registers. */
const ADMISSION_DECODERS: readonly {
  readonly id: string;
  readonly detect: (header: Uint8Array) => boolean;
  readonly decode: (bytes: Uint8Array) => Result<AudioInfo>;
}[] = [
  { id: AUDIO_MIDI_ID, detect: detectMidi, decode: decodeMidi },
  { id: AUDIO_WAV_ID, detect: detectWav, decode: decodeWav },
  { id: AUDIO_OPUS_ID, detect: detectOpus, decode: decodeOpus },
  { id: AUDIO_VORBIS_ID, detect: detectVorbis, decode: decodeVorbis },
  { id: AUDIO_MP3_ID, detect: detectMp3, decode: decodeMp3 },
  { id: AUDIO_FLAC_ID, detect: detectFlac, decode: decodeFlac },
];

/** What admission decided about one file's bytes. */
export type AudioAdmissionDecision =
  | { readonly kind: "admitted"; readonly info: AudioInfo }
  /** `detectedFormat` is the decoder whose header matched, or `null` when no decoder accepts the bytes. */
  | { readonly kind: "refused"; readonly detectedFormat: string | null; readonly message: string };

function ascii(bytes: Uint8Array, at: number, text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[at + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

/**
 * Classify one file's bytes: an admitted format with the header-derived info, or a refusal and why. Pure and
 * deterministic; the bytes select the decoder, never the file name (`docs/spec/engine/audio-media.md#audio-format-policy`).
 */
export function classifyAudioAdmission(bytes: Uint8Array): AudioAdmissionDecision {
  const header = bytes.subarray(0, 64);
  for (const decoder of ADMISSION_DECODERS) {
    if (!decoder.detect(header)) continue;
    const decoded = decoder.decode(bytes);
    return decoded.ok
      ? { kind: "admitted", info: decoded.value }
      : { kind: "refused", detectedFormat: decoder.id, message: `${decoder.id} could not be read: ${decoded.error.message}` };
  }
  if (bytes.length >= 12 && ascii(bytes, 4, "ftyp")) {
    return { kind: "refused", detectedFormat: null, message: "An ISO media container (AAC in .m4a, MP4) is not a format the game plays." };
  }
  if (bytes.length >= 4 && ascii(bytes, 0, "OggS")) {
    return { kind: "refused", detectedFormat: null, message: "This Ogg file is not Ogg Opus or Ogg Vorbis (Ogg FLAC and other Ogg codecs are not played)." };
  }
  return { kind: "refused", detectedFormat: null, message: "No decoder accepts these bytes: not WAV, MIDI, Ogg Opus, Ogg Vorbis, MP3 or FLAC." };
}

/** An authored audio file offered to admission: its own name and its own bytes. */
export interface AudioAdmissionFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** An admitted file, as the import report records it. */
export interface AdmittedAudio {
  /** The authored file name, unchanged. */
  readonly name: string;
  /** The project-relative path the bytes are at now. */
  readonly path: string;
  /** The decoder id: `"audio.wav"`, `"audio.midi"`, `"audio.opus"`, `"audio.vorbis"`, `"audio.mp3"` or `"audio.flac"`. */
  readonly format: string;
  /** The exact length in 60 Hz ticks, from the file's headers, or `null` when unknown. */
  readonly lengthTicks: number | null;
  readonly sampleRateHz: number | null;
  readonly channels: number | null;
  /** Import-report notes, e.g. `mp3-loop-best-effort`. */
  readonly notes: readonly AudioAdmissionNote[];
  /** False when the folder already held these exact bytes under this name: nothing was written. */
  readonly copied: boolean;
}

/** A file admission reported and left out. */
export interface AudioAdmissionFinding {
  readonly name: string;
  /** `media.asset-format` for bytes the game cannot play; `media.asset-conflict` for a different file already there. */
  readonly code: "media.asset-format" | "media.asset-conflict";
  readonly message: string;
  /** The decoder whose header matched, when one did. */
  readonly detectedFormat: string | null;
}

/** What one admission batch did: the files it admitted and the files it reported. */
export interface AudioAdmissionReport {
  readonly admitted: readonly AdmittedAudio[];
  readonly reported: readonly AudioAdmissionFinding[];
}

export type AudioAdmissionOutcome =
  | { readonly ok: true; readonly report: AudioAdmissionReport }
  /** The host could not read or write a file, or the call itself was wrong; content refusals are in the report. */
  | { readonly ok: false; readonly message: string };

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

/**
 * Admit authored audio files into the game's `Media` folder
 * (`docs/spec/engine/audio-media.md#audio-admission`): every admitted file is written under its own name with its
 * own bytes, a refused file writes nothing, and an existing file with different bytes is never overwritten.
 * `subfolder` keeps an import's relative path inside `Media`.
 */
export async function admitAudioFiles(
  services: { readonly fs: Pick<FileSystemService, "list" | "read" | "write"> },
  layout: ProjectLayout,
  files: readonly AudioAdmissionFile[],
  subfolder = "",
): Promise<AudioAdmissionOutcome> {
  const sub = subfolder.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  if (sub !== "" && sub.split("/").some((part) => unusableName(part) !== null)) {
    return { ok: false, message: `"${subfolder}" is not a folder inside ${reservedFolder(layout, "media")}.` };
  }
  const folder = sub === "" ? reservedFolder(layout, "media") : `${reservedFolder(layout, "media")}/${sub}`;

  const listed = await services.fs.list(folder);
  if (!listed.ok && listed.error.code !== "not-found") return { ok: false, message: `Could not read ${folder}: ${listed.error.message}` };
  const existing = new Map<string, string>();
  if (listed.ok) for (const entry of listed.value) existing.set(foldPath(entry.name), entry.name);

  const admitted: AdmittedAudio[] = [];
  const reported: AudioAdmissionFinding[] = [];
  for (const file of files) {
    const unusable = unusableName(file.name);
    if (unusable !== null) return { ok: false, message: unusable };
    const decision = classifyAudioAdmission(file.bytes);
    if (decision.kind === "refused") {
      reported.push({ name: file.name, code: "media.asset-format", message: decision.message, detectedFormat: decision.detectedFormat });
      continue;
    }
    const clash = existing.get(foldPath(file.name));
    const path = `${folder}/${clash ?? file.name}`;
    if (clash !== undefined) {
      const held = await services.fs.read(path);
      if (!held.ok) return { ok: false, message: `Could not read ${path}: ${held.error.message}` };
      if (!sameBytes(held.value, file.bytes)) {
        reported.push({ name: file.name, code: "media.asset-conflict", message: `${path} already exists with different bytes and was not overwritten.`, detectedFormat: decision.info.format });
        continue;
      }
    } else {
      const written = await services.fs.write(path, file.bytes);
      if (!written.ok) return { ok: false, message: `Could not write ${path}: ${written.error.message}` };
      existing.set(foldPath(file.name), file.name);
    }
    admitted.push({
      name: clash ?? file.name,
      path,
      format: decision.info.format,
      lengthTicks: decision.info.lengthTicks,
      sampleRateHz: decision.info.sampleRateHz,
      channels: decision.info.channels,
      notes: decision.info.format === AUDIO_MP3_ID ? [MP3_LOOP_BEST_EFFORT] : [],
      copied: clash === undefined,
    });
  }
  return { ok: true, report: { admitted, reported } };
}
