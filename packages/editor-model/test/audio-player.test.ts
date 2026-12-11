// The read-only audio player's model (T-80, story 14.17). Lengths are the core decoders' own header facts, the bank
// order follows docs/spec/engine/audio-media.md#soundfont-layers, and every preview action has a declared command.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  audioBankProblemOf,
  audioPlayerAssetOf,
  audioPlayerAuthorBankNote,
  audioPlayerBankChoices,
  audioPlayerBankCommandDefinitions,
  audioPlayerBankOf,
  audioPlayerDefaultBankKey,
  audioPlayerDetailOf,
  audioPlayerEnded,
  audioPlayerLoopNote,
  audioPlayerName,
  audioPlayerPatchGapText,
  audioPlayerPositionText,
  audioPlayerPositionTicks,
  audioPlayerSecondsText,
  audioPlayerTestNoteMidi,
  audioPlayerTicksText,
  isAudioAssetPath,
  isAudioPlayerPath,
  isSoundBank,
  isSoundBankAssetPath,
  AUDIO_PLAYER_COMMANDS,
  MP3_LOOP_BEST_EFFORT_TEXT,
  type AudioBankCandidate,
} from "../src/index.ts";

/** One authored fixture, as the admission tests read the same bytes. */
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/audio/${name}`, import.meta.url)));

/** A PCM 16-bit mono WAV: `frames` sample frames at `rate` Hz, with a valid `fmt ` and `data` chunk. */
function wav(frames: number, rate = 8000): Uint8Array {
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  for (const [offset, tag] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) bytes.set(Buffer.from(tag, "ascii"), offset);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint32(40, frames * 2, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  return bytes;
}

// A hand-authored Standard MIDI File, format 0: middle C on at tick 0, off at tick 96, division 96, default tempo.
const MIDI = new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107, 0, 0, 0, 12, 0, 144, 60, 100, 96, 128, 60, 0, 0, 255, 47, 0]);

/** The first twelve bytes are all `isSoundBank` reads: a RIFF container whose form is `sfbk`. */
const bankBytes = (form = "sfbk"): Uint8Array => {
  const bytes = new Uint8Array(20);
  bytes.set(Buffer.from(`RIFF${String.fromCharCode(16, 0, 0, 0)}${form}`, "latin1"));
  return bytes;
};

const candidate = (path: string, bytes: Uint8Array | null = bankBytes(), problem: string | null = null): AudioBankCandidate => ({ path, bytes, problem });

test("audio extensions open every admitted format in the player (14.16)", () => {
  for (const path of ["Media/tone.wav", "Media/theme.mid", "Media/theme.MIDI", "dir/x.WaV", "Media/song.mp3", "Media/song.ogg", "Media/song.opus", "Media/song.flac"]) ok(isAudioAssetPath(path), path);
  for (const path of ["Media/bank.sf2", "Media/no-extension", "Media/song.vorbis"]) equal(isAudioAssetPath(path), false, path);
});

test("a SoundFont's own extensions open in the player to test the bank, judged by content when it opens", () => {
  for (const path of ["Media/bank.sf2", "Media/bank.SF3", "dir/x.Sf2"]) ok(isSoundBankAssetPath(path), path);
  for (const path of ["Media/bank.sf4", "Media/bank", "Media/theme.mid"]) equal(isSoundBankAssetPath(path), false, path);
  // Nothing else starts opening just because a bank does.
  for (const path of ["Media/bank.sf2", "Media/theme.mid", "Media/tone.wav", "Media/song.mp3", "Media/song.opus"]) ok(isAudioPlayerPath(path), path);
});

test("the test note is a one-note MIDI file that selects the preset it is played with", () => {
  const decoded = audioPlayerAssetOf(audioPlayerTestNoteMidi(1, 48));
  ok(decoded.ok);
  equal(decoded.value.lengthTicks, 15, "a quarter of a second at 120 bpm, not the whole song");
  const bytes = audioPlayerTestNoteMidi(1, 48);
  ok(bytes.length > 20);
  equal(String.fromCharCode(...bytes.subarray(0, 4)), "MThd");
  deepEqual([...bytes.subarray(bytes.length - 4)], [0, 0xff, 0x2f, 0], "the track ends explicitly");
  // The bank select (CC 0 = 1) precedes the program change (0xC0 = 48), as General MIDI expects.
  const bankSelect = bytes.findIndex((byte, at) => byte === 0xb0 && bytes[at + 1] === 0 && bytes[at + 2] === 1);
  const program = bytes.findIndex((byte, at) => byte === 0xc0 && bytes[at + 1] === 48);
  ok(bankSelect >= 0 && program > bankSelect);
});

test("a bank that lacks a song's preset says which bank and program it substituted, or that a channel is silent", () => {
  equal(audioPlayerPatchGapText([]), null);
  equal(
    audioPlayerPatchGapText([{ percussion: false, bank: 1, program: 48, substitute: { bank: 0, program: 48 } }]),
    "This SoundFont has no preset for bank 1 program 48 (GM 49), so bank 0 program 48 plays instead.",
  );
  equal(
    audioPlayerPatchGapText([{ percussion: true, bank: 128, program: 40, substitute: null }]),
    "This SoundFont has no preset for percussion program 40 (GM 41), so that channel is silent.",
  );
});

test("the player's heading is the file's own name", () => {
  equal(audioPlayerName("Media/sub/theme.mid"), "theme.mid");
  equal(audioPlayerName("Media\\theme.wav"), "theme.wav");
  equal(audioPlayerName("theme.wav"), "theme.wav");
});

test("a WAV's length, rate and channels come from its own header", () => {
  const decoded = audioPlayerAssetOf(wav(800));
  ok(decoded.ok);
  deepEqual(decoded.value, { format: "wav", lengthTicks: 6, sampleRateHz: 8000, channels: 1 });
  equal(audioPlayerDetailOf(decoded.value), "WAV · 8 kHz · mono · 0.10 s (6 ticks)");
});

test("a MIDI file's length comes from its tempo and division, and it has no sample rate", () => {
  const decoded = audioPlayerAssetOf(MIDI);
  ok(decoded.ok);
  deepEqual(decoded.value, { format: "midi", lengthTicks: 30, sampleRateHz: null, channels: null });
  equal(audioPlayerDetailOf(decoded.value), "MIDI · 0.50 s (30 ticks)");
});

test("each admitted compressed format and high-bit WAV takes its header length, rate and channels", () => {
  const admitted = [
    { name: "tiny.opus", format: "opus", sampleRateHz: 48000, channels: 1 },
    { name: "tiny.ogg", format: "vorbis", sampleRateHz: 48000, channels: 2 },
    { name: "tiny.mp3", format: "mp3", sampleRateHz: 44100, channels: 1 },
    { name: "tiny.flac", format: "flac", sampleRateHz: 48000, channels: 1 },
    { name: "tiny-24.wav", format: "wav", sampleRateHz: 48000, channels: 1 },
    { name: "tiny-float.wav", format: "wav", sampleRateHz: 48000, channels: 1 },
  ] as const;
  for (const row of admitted) {
    const decoded = audioPlayerAssetOf(fixture(row.name));
    ok(decoded.ok, row.name);
    deepEqual(decoded.value, { format: row.format, lengthTicks: 6, sampleRateHz: row.sampleRateHz, channels: row.channels }, row.name);
  }
  const opus = audioPlayerAssetOf(fixture("tiny.opus"));
  ok(opus.ok);
  equal(audioPlayerDetailOf(opus.value), "Opus · 48 kHz · mono · 0.10 s (6 ticks)");
});

test("bytes admission refuses are refused with the same reason, so the player never promises what import rejects", () => {
  const aac = audioPlayerAssetOf(fixture("tiny.m4a"));
  equal(aac.ok, false);
  if (!aac.ok) ok(/ISO media container/.test(aac.message), aac.message);
  const oggFlac = audioPlayerAssetOf(fixture("tiny-oggflac.ogg"));
  equal(oggFlac.ok, false);
  if (!oggFlac.ok) ok(/not Ogg Opus or Ogg Vorbis/.test(oggFlac.message), oggFlac.message);
  const junk = audioPlayerAssetOf(Uint8Array.of(0));
  equal(junk.ok, false);
  if (!junk.ok) ok(/No decoder accepts these bytes/.test(junk.message), junk.message);
});

test("the MP3 loop note is shown only for MP3", () => {
  equal(audioPlayerLoopNote("mp3"), MP3_LOOP_BEST_EFFORT_TEXT);
  for (const format of ["wav", "midi", "opus", "vorbis", "flac"] as const) equal(audioPlayerLoopNote(format), null, format);
});

test("damaged bytes are refused by the core decoder, which names what is wrong", () => {
  const decoded = audioPlayerAssetOf(Uint8Array.of(82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69));
  equal(decoded.ok, false);
  if (!decoded.ok) ok(decoded.message.length > 0);
});

test("seconds and ticks are said in both units, and an unstated length says so", () => {
  equal(audioPlayerSecondsText(30), "0.50 s");
  equal(audioPlayerSecondsText(null), "unknown length");
  equal(audioPlayerTicksText(1), "1 tick");
  equal(audioPlayerTicksText(30), "30 ticks");
  equal(audioPlayerTicksText(null), "unknown ticks");
  equal(audioPlayerPositionText(15, 30), "0.25 s (15 ticks) of 0.50 s (30 ticks)");
  equal(audioPlayerPositionText(0, null), "0.00 s (0 ticks) of unknown length (unknown ticks)");
});

test("a loop wraps, a one-shot clamps, and an unstated length never wraps", () => {
  equal(audioPlayerPositionTicks(350, 30, true), 21);
  equal(audioPlayerPositionTicks(350, 30, false), 21);
  equal(audioPlayerPositionTicks(1000, 30, false), 30);
  equal(audioPlayerPositionTicks(1000, 30, true), 0);
  equal(audioPlayerPositionTicks(-50, 30, false), 0);
  equal(audioPlayerPositionTicks(500, null, true), 30);
  equal(audioPlayerPositionTicks(500, 0, false), 30);
});

test("only a one-shot with a stated length ends by itself", () => {
  equal(audioPlayerEnded(30, 30, false), true);
  equal(audioPlayerEnded(29, 30, false), false);
  equal(audioPlayerEnded(30, 30, true), false);
  equal(audioPlayerEnded(30, null, false), false);
  equal(audioPlayerEnded(30, 0, false), false);
});

test("SF2 and SF3 share the RIFF sfbk container, and other bytes are not a bank", () => {
  ok(isSoundBank(bankBytes("sfbk")));
  equal(isSoundBank(bankBytes("WAVE")), false);
  equal(isSoundBank(Buffer.from("not a sound font", "ascii")), false);
  equal(isSoundBank(new Uint8Array(8)), false);
});

test("a bank's problem is judged from its bytes, and says what is wrong", () => {
  equal(audioBankProblemOf("Media/ok.sf2", bankBytes(), null), null);
  equal(audioBankProblemOf("Media/empty.sf2", new Uint8Array(0), null), '"empty.sf2" is empty, so there is no bank to play with.');
  equal(audioBankProblemOf("Media/junk.sf2", Buffer.from("junk bytes", "ascii"), null), '"junk.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container.');
  equal(audioBankProblemOf("Media/lost.sf2", null, 'The game\'s default SoundFont "lost.sf2" could not be read from the project.'), 'The game\'s default SoundFont "lost.sf2" could not be read from the project. It cannot be used in this preview.');
});

test("banks are offered in soundfont-layers order: the game default, the project, then the bundled bank", () => {
  const choices = audioPlayerBankChoices({
    author: candidate("Media/author.sf2"),
    project: [candidate("Media/other.sf2"), candidate("Media/broken.sf2", null, '"broken.sf2" is empty, so there is no bank to play with.')],
  });
  deepEqual(choices.map((choice) => choice.key), ["author:Media/author.sf2", "project:Media/other.sf2", "project:Media/broken.sf2", "bundled"]);
  deepEqual(choices.map((choice) => choice.label), ["Game default: author.sf2", "other.sf2", "broken.sf2", "Bundled bank"]);
  equal(choices[0]?.author, true);
  equal(choices[2]?.problem, '"broken.sf2" is empty, so there is no bank to play with.');
  equal(choices[2]?.bytes, null);
  equal(choices.at(-1)?.path, null);
});

test("the game's own bank is not listed twice when the project scan finds it", () => {
  const choices = audioPlayerBankChoices({
    author: candidate("Media/Theme.SF2"),
    project: [candidate("media/theme.sf2"), candidate("Media/other.sf3")],
  });
  deepEqual(choices.map((choice) => choice.label), ["Game default: Theme.SF2", "other.sf3", "Bundled bank"]);
});

test("the default bank is the game's own when it works, and the bundled bank when it does not", () => {
  const working = audioPlayerBankChoices({ author: candidate("Media/author.sf2"), project: [candidate("Media/other.sf2")] });
  equal(audioPlayerDefaultBankKey(working), "author:Media/author.sf2");
  equal(audioPlayerAuthorBankNote(working), null);

  const broken = audioPlayerBankChoices({
    author: candidate("Media/author.sf2", null, '"author.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container.'),
    project: [],
  });
  equal(audioPlayerDefaultBankKey(broken), "bundled");
  equal(
    audioPlayerAuthorBankNote(broken),
    'The game\'s default SoundFont cannot be used, so the bundled bank plays instead. "author.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container.',
  );

  const none = audioPlayerBankChoices({ author: null, project: [] });
  equal(audioPlayerDefaultBankKey(none), "bundled");
  equal(audioPlayerAuthorBankNote(none), null);
});

test("a stale bank key falls back to the bundled bank rather than a missing choice", () => {
  const choices = audioPlayerBankChoices({ author: null, project: [candidate("Media/other.sf2")] });
  equal(audioPlayerBankOf(choices, "project:gone.sf2").key, "bundled");
  equal(audioPlayerBankOf(choices, "project:Media/other.sf2").label, "other.sf2");
});

test("every preview action is a declared command, and each bank gets its own", () => {
  deepEqual(AUDIO_PLAYER_COMMANDS.definitions.map((command) => command.id), ["audioPlayer.play", "audioPlayer.stop", "audioPlayer.toggleLoop", "audioPlayer.close"]);
  const choices = audioPlayerBankChoices({
    author: candidate("Media/author.sf2"),
    project: [candidate("Media/broken.sf2", null, '"broken.sf2" is empty, so there is no bank to play with.')],
  });
  const bankCommands = audioPlayerBankCommandDefinitions(choices);
  deepEqual(bankCommands.map((command) => command.id), ["audioPlayer.bank0", "audioPlayer.bank1", "audioPlayer.bank2"]);
  equal(bankCommands[1]?.enabled?.({} as never), '"broken.sf2" is empty, so there is no bank to play with.');
  equal(bankCommands[0]?.enabled?.({} as never), true);
});
