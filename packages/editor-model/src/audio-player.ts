/**
 * The read-only audio player's model (T-80, story 14.17; compressed formats story 14.16).
 *
 * The player previews one audio asset exactly as the game will play it and never changes the game's settings or the
 * file. Length is read from the file's own header by the core decoders
 * (`docs/spec/engine/audio-media.md#audio-wav-midi-length`), so position and length are stated in the engine's 60 Hz
 * ticks as well as in seconds. WAV, MIDI, Ogg Opus, Ogg Vorbis, MP3 and FLAC play; the bytes select the decoder, never
 * the name (`docs/spec/engine/audio-media.md#audio-format-policy`). A MIDI file may be previewed against the game's
 * default bank, a bank in the project, or the bundled bank, in the `soundfont-layers` order; choosing one changes only
 * the preview. An MP3 is previewed with its loop warning.
 *
 * This module is pure and DOM-free. The view in `editor-ui` reads the files through the host's filesystem service and
 * asks the host's audio output to play.
 */

import { admittedAudioContentOf, MP3_LOOP_BEST_EFFORT_TEXT, type AdmittedAudioContent } from "./audio-admission.ts";

/** One audio asset's format facts, as the core decoders report them. */
export interface AudioPlayerAsset {
  readonly format: AdmittedAudioContent;
  /** The exact length in 60 Hz ticks, or `null` when the header does not state one. */
  readonly lengthTicks: number | null;
  readonly sampleRateHz: number | null;
  readonly channels: number | null;
}

export type AudioPlayerOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

/**
 * Extensions that open in the audio player. The bytes decide what plays; this only picks which navigator rows open here.
 * Every admitted format is listed (story 14.16), including the Ogg container's usual `.ogg` name.
 */
export const AUDIO_FILE_EXTENSIONS = [".wav", ".mid", ".midi", ".opus", ".ogg", ".mp3", ".flac"] as const;

const AUDIO_EXTENSIONS = new Set<string>(AUDIO_FILE_EXTENSIONS);

/** Whether `path` names a file the audio player opens (T-80). */
export function isAudioAssetPath(path: string): boolean {
  const dot = path.lastIndexOf(".");
  return dot >= 0 && AUDIO_EXTENSIONS.has(path.slice(dot).toLowerCase());
}

/** Whether `path` names a SoundFont bank the audio player opens to test it against the project's MIDI songs (T-80). */
export function isSoundBankAssetPath(path: string): boolean {
  if (path.lastIndexOf(".") < 0) return false;
  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  return extension === ".sf2" || extension === ".sf3";
}

/** Whether `path` opens in the read-only audio player, as a sound or as a SoundFont bank to test. */
export function isAudioPlayerPath(path: string): boolean {
  return isAudioAssetPath(path) || isSoundBankAssetPath(path);
}

/** The file's own name, for the player's heading and its tab title. */
export function audioPlayerName(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut < 0 ? path : path.slice(cut + 1);
}

/**
 * The asset's format facts from its own bytes, judged exactly as admission judges them: WAV, MIDI, Ogg Opus, Ogg
 * Vorbis, MP3 or FLAC (`docs/spec/engine/audio-media.md#audio-format-policy`). A file admission would refuse is refused
 * here with the same reason, so the player never disagrees with the import report about what the game can play.
 */
export function audioPlayerAssetOf(bytes: Uint8Array): AudioPlayerOutcome<AudioPlayerAsset> {
  const admitted = admittedAudioContentOf(bytes);
  if (!admitted.ok) return { ok: false, message: admitted.message };
  return {
    ok: true,
    value: {
      format: admitted.content,
      lengthTicks: admitted.info.lengthTicks,
      sampleRateHz: admitted.info.sampleRateHz,
      channels: admitted.info.channels,
    },
  };
}

/** The label the player shows for an admitted format. */
const FORMAT_LABEL: Readonly<Record<AdmittedAudioContent, string>> = {
  wav: "WAV",
  midi: "MIDI",
  opus: "Opus",
  vorbis: "Vorbis",
  mp3: "MP3",
  flac: "FLAC",
};

/**
 * The loop warning an MP3 previews with: its encoder's delay and padding can make the loop seam audible
 * (`docs/spec/engine/audio-media.md#audio-admission`, item 4). Every other admitted format loops as its header states.
 */
export function audioPlayerLoopNote(format: AdmittedAudioContent): string | null {
  return format === "mp3" ? MP3_LOOP_BEST_EFFORT_TEXT : null;
}

/** The asset's length, in seconds, to two places; `unknown length` when the header states none. */
export function audioPlayerSecondsText(ticks: number | null): string {
  return ticks === null ? "unknown length" : `${(ticks / 60).toFixed(2)} s`;
}

/** The same length in the engine's 60 Hz ticks. */
export function audioPlayerTicksText(ticks: number | null): string {
  if (ticks === null) return "unknown ticks";
  return `${ticks} ${ticks === 1 ? "tick" : "ticks"}`;
}

/** The line under the transport: format, sample rate and channels where the format has them, then the length. */
export function audioPlayerDetailOf(asset: AudioPlayerAsset): string {
  const parts: string[] = [FORMAT_LABEL[asset.format]];
  if (asset.sampleRateHz !== null) {
    const rate = asset.sampleRateHz;
    parts.push(`${rate % 1000 === 0 ? String(rate / 1000) : (rate / 1000).toFixed(1)} kHz`);
  }
  if (asset.channels !== null) {
    parts.push(asset.channels === 1 ? "mono" : asset.channels === 2 ? "stereo" : `${asset.channels} channels`);
  }
  parts.push(`${audioPlayerSecondsText(asset.lengthTicks)} (${audioPlayerTicksText(asset.lengthTicks)})`);
  return parts.join(" · ");
}

/** Where playback has reached, from the elapsed time and the file's own length. A loop wraps; a one-shot clamps. */
export function audioPlayerPositionTicks(elapsedMs: number, lengthTicks: number | null, loop: boolean): number {
  const elapsed = Math.max(0, Math.floor(elapsedMs * 60 / 1000));
  if (lengthTicks === null || lengthTicks <= 0) return elapsed;
  return loop ? elapsed % lengthTicks : Math.min(elapsed, lengthTicks);
}

/** Whether a one-shot playback has reached its end and should stop by itself. */
export function audioPlayerEnded(positionTicks: number, lengthTicks: number | null, loop: boolean): boolean {
  return !loop && lengthTicks !== null && lengthTicks > 0 && positionTicks >= lengthTicks;
}

/** `position / length` for one playing or stopped asset. */
export function audioPlayerPositionText(positionTicks: number, lengthTicks: number | null): string {
  return `${(positionTicks / 60).toFixed(2)} s (${audioPlayerTicksText(positionTicks)}) of ${audioPlayerSecondsText(lengthTicks)} (${audioPlayerTicksText(lengthTicks)})`;
}

/** A file is a SoundFont bank when its bytes start with a RIFF container of form `sfbk` (SF2 and SF3 share it). */
export function isSoundBank(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const tag = (at: number): string => String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);
  return tag(0) === "RIFF" && tag(8) === "sfbk";
}

/** The bare file name of a project path, for a bank's label. */
function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut < 0 ? path : path.slice(cut + 1);
}

/** One bank the player offers: the game's default, a bank in the project, or the bundled bank. */
export interface AudioBankChoice {
  /** Stable identity used by its command id: `bundled`, `author:<path>` or `project:<path>`. */
  readonly key: string;
  /** The project path the bank is read from; `null` for the bundled bank. */
  readonly path: string | null;
  readonly label: string;
  /** The bank's bytes; `null` when it is the bundled bank or could not be used. */
  readonly bytes: Uint8Array | null;
  /** Why the bank cannot play a preview, in a sentence; `null` when it can. */
  readonly problem: string | null;
  /** Whether this is the game's configured default (the author layer). */
  readonly author: boolean;
}

/** A bank file the player found and read (or failed to). */
export interface AudioBankCandidate {
  readonly path: string;
  readonly bytes: Uint8Array | null;
  readonly problem: string | null;
}

export interface AudioPlayerBanksInput {
  /** The game's `defaultSoundFont`, or `null` when it sets none or the setting cannot be read. */
  readonly author: AudioBankCandidate | null;
  readonly project: readonly AudioBankCandidate[];
}

/** A candidate's problem, judged from its bytes only: unreadable, empty, or not a SoundFont bank container. */
export function audioBankProblemOf(path: string, bytes: Uint8Array | null, readProblem: string | null): string | null {
  if (readProblem !== null) return `${readProblem} It cannot be used in this preview.`;
  if (bytes === null || bytes.length === 0) return `"${baseName(path)}" is empty, so there is no bank to play with.`;
  if (!isSoundBank(bytes)) return `"${baseName(path)}" is not a SoundFont bank: its bytes are not a RIFF sfbk container.`;
  return null;
}

/**
 * The banks the player offers, in the `soundfont-layers` order the game resolves them: the game's default (author)
 * first, then each bank found in the project, then the bundled bank. The author bank is listed even when it cannot be
 * used, so the author is told rather than silently given different instruments.
 */
export function audioPlayerBankChoices(input: AudioPlayerBanksInput): readonly AudioBankChoice[] {
  const choices: AudioBankChoice[] = [];
  if (input.author !== null) {
    choices.push({
      key: `author:${input.author.path}`,
      path: input.author.path,
      label: `Game default: ${baseName(input.author.path)}`,
      bytes: input.author.problem === null ? input.author.bytes : null,
      problem: input.author.problem,
      author: true,
    });
  }
  const seen = new Set(input.author === null ? [] : [input.author.path.toLowerCase()]);
  for (const candidate of input.project) {
    const folded = candidate.path.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    choices.push({
      key: `project:${candidate.path}`,
      path: candidate.path,
      label: baseName(candidate.path),
      bytes: candidate.problem === null ? candidate.bytes : null,
      problem: candidate.problem,
      author: false,
    });
  }
  choices.push({ key: "bundled", path: null, label: "Bundled bank", bytes: null, problem: null, author: false });
  return choices;
}

/** The choice the player starts on: the author bank when it works, otherwise the bundled bank (rank 4). */
export function audioPlayerDefaultBankKey(choices: readonly AudioBankChoice[]): string {
  const author = choices.find((choice) => choice.author && choice.problem === null);
  return author?.key ?? "bundled";
}

/** The note the player shows when the game's default bank cannot be used, so the fallback is never silent. */
export function audioPlayerAuthorBankNote(choices: readonly AudioBankChoice[]): string | null {
  const author = choices.find((choice) => choice.author);
  if (author === undefined || author.problem === null) return null;
  return `The game's default SoundFont cannot be used, so the bundled bank plays instead. ${author.problem}`;
}

/** The chosen bank, or the bundled one when a stale key no longer names a bank. */
export function audioPlayerBankOf(choices: readonly AudioBankChoice[], key: string): AudioBankChoice {
  return choices.find((choice) => choice.key === key) ?? choices[choices.length - 1]!;
}

/**
 * A one-note Standard MIDI File (format 0) that selects `bank`/`program` and sounds middle C for a quarter of a second:
 * the test note the player plays with a chosen instrument. Division 96 and the default 120 bpm make the note's own
 * length 15 engine ticks; the bank select is MIDI CC 0, then the program change, then the note.
 */
export function audioPlayerTestNoteMidi(bank: number, program: number): Uint8Array {
  const body = [
    0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, // tempo: 500000 µs per quarter, the MIDI default (120 bpm)
    0, 0xb0, 0, bank & 0x7f, // bank select MSB
    0, 0xc0, program & 0x7f, // program change
    0, 0x90, 60, 100, // note on, middle C
    0x30, 0x80, 60, 0, // a 48-tick note off (half a quarter at division 96)
    0, 0xff, 0x2f, 0, // end of track
  ];
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x00, 0x60];
  const track = [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255];
  return Uint8Array.from([...header, ...track, ...body]);
}

/** One instrument a project MIDI asks for that a SoundFont does not have exactly, in the raw 0-127 numbers the file uses. */
export interface AudioPatchGap {
  readonly percussion: boolean;
  readonly bank: number;
  readonly program: number;
  /** The preset that plays instead, or `null` when the request resolves to silence. */
  readonly substitute: { readonly bank: number; readonly program: number } | null;
}

/**
 * Why a MIDI song will not sound exactly as written through a bank, in sentences: which bank and program each channel
 * asked for, and whether another preset plays instead or the channel is silent
 * (`docs/spec/engine/audio-media.md#midi-bank-fallback`). `null` when the bank has every preset the song asks for.
 */
export function audioPlayerPatchGapText(gaps: readonly AudioPatchGap[]): string | null {
  if (gaps.length === 0) return null;
  const items = gaps.map((gap) => {
    const wanted = gap.percussion
      ? `percussion program ${gap.program} (GM ${gap.program + 1})`
      : `bank ${gap.bank} program ${gap.program} (GM ${gap.program + 1})`;
    if (gap.substitute === null) return `${wanted}, so that channel is silent`;
    const instead = gap.percussion
      ? `percussion program ${gap.substitute.program}`
      : `bank ${gap.substitute.bank} program ${gap.substitute.program}`;
    return `${wanted}, so ${instead} plays instead`;
  });
  return `This SoundFont has no preset for ${items.join("; ")}.`;
}
