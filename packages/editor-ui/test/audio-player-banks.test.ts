// The audio player's bank source: the game's default SoundFont comes from the main file, and every bank file in the
// game's Media folder is offered in soundfont-layers order. Reading never changes the project.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import { applyMainSettings } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { listAudioPlayerMidiSongs, loadAudioPlayerBanks, readAuthorSoundFont, type AudioBankSource } from "../src/audio-player-banks.ts";

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** A RIFF container whose form is the given four characters; `sfbk` is a SoundFont bank (SF2 or SF3). */
function bank(form = "sfbk"): Uint8Array {
  const bytes = new Uint8Array(20);
  bytes.set(ascii(`RIFF${String.fromCharCode(16, 0, 0, 0)}${form}`));
  return bytes;
}

function mainWithSoundFont(soundFont: string): Uint8Array {
  const written = writeMainFile(applyMainSettings(newProjectMainFile(), { defaultSoundFont: soundFont }));
  if (!written.ok) throw new Error("the main file must serialize");
  return written.value;
}

const MAIN = mainWithSoundFont("theme.sf2");

function source(files: Record<string, Uint8Array>, options: { readonly main?: string | null; readonly projectFolder?: string } = {}): AudioBankSource {
  const host = createMemoryPlatformServices({ files });
  return { fs: host.fs, projectId: "memory-project", layout: { projectFolder: options.projectFolder ?? "" }, main: options.main === undefined ? "Main/demo.gam" : options.main };
}

test("the game's default bank is read from the main file and judged by its bytes", async () => {
  const wanted = bank();
  const loaded = await loadAudioPlayerBanks(source({ "Main/demo.gam": MAIN, "Media/theme.sf2": wanted }));
  equal(loaded.author?.path, "Media/theme.sf2");
  ok(loaded.author?.problem === null);
  deepEqual(loaded.author?.bytes, wanted);
});

test("an SF3 bank named .sf2 is the game's usable default, because the container decides", async () => {
  const sf3 = bank("sfbk");
  sf3[16] = 0xaa;
  const loaded = await loadAudioPlayerBanks(source({ "Main/demo.gam": MAIN, "Media/theme.sf2": sf3 }));
  equal(loaded.author?.problem, null);
  deepEqual(loaded.author?.bytes, sf3);
});

test("a configured bank that does not resolve is listed with its problem rather than silently dropped", async () => {
  const loaded = await loadAudioPlayerBanks(source({ "Main/demo.gam": MAIN }));
  equal(loaded.author?.path, "Media/theme.sf2");
  equal(loaded.author?.bytes, null);
  equal(loaded.author?.problem, 'The game\'s default SoundFont "theme.sf2" could not be read from the project. It cannot be used in this preview.');
});

test("an invalid bank file is listed with why it cannot play", async () => {
  const loaded = await loadAudioPlayerBanks(source({ "Main/demo.gam": MAIN, "Media/theme.sf2": ascii("not a sound font") }));
  equal(loaded.author?.problem, '"theme.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container.');
  // The choice the player builds drops the unusable bytes; the candidate still says which file was read.
  equal(loaded.author?.path, "Media/theme.sf2");
});

test("a game that sets no bank has no author bank", async () => {
  const main = writeMainFile(newProjectMainFile());
  if (!main.ok) throw new Error("the main file must serialize");
  const loaded = await loadAudioPlayerBanks(source({ "Main/demo.gam": main.value, "Media/theme.sf2": bank() }));
  equal(loaded.author, null);
  equal(await readAuthorSoundFont(source({ "Main/demo.gam": main.value })), null);
});

test("every bank in the game's Media folder and its sub-folders is offered; files that are not banks are not", async () => {
  const loaded = await loadAudioPlayerBanks(source({
    "Main/demo.gam": MAIN,
    "Media/theme.sf2": bank(),
    "Media/other.sf3": bank(),
    "Media/sub/deep.sf2": bank(),
    "Media/voice.wav": bank("WAVE"),
    "Media/broken.sf2": ascii("junk bytes"),
  }));
  deepEqual(loaded.project.map((candidate) => candidate.path), ["Media/broken.sf2", "Media/other.sf3", "Media/sub/deep.sf2", "Media/theme.sf2"]);
  equal(loaded.project.find((candidate) => candidate.path === "Media/broken.sf2")?.problem, '"broken.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container.');
  equal(loaded.project.find((candidate) => candidate.path === "Media/theme.sf2")?.problem, null);
});

test("a bank stored under another name is found by its sfbk header, not its extension", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/demo.gam": MAIN, "Media/hidden.bin": bank(), "Media/theme.sf2": bank(), "Media/notes.txt": ascii("plain text") } });
  const fs = {
    ...host.fs,
    readPrefix: async (path: string, maxBytes: number) => {
      const read = await host.fs.read(path);
      return read.ok ? { ok: true as const, value: read.value.slice(0, maxBytes) } : read;
    },
  };
  const loaded = await loadAudioPlayerBanks({ fs, projectId: "memory-project", layout: { projectFolder: "" }, main: "Main/demo.gam" });
  deepEqual(loaded.project.map((candidate) => candidate.path), ["Media/hidden.bin", "Media/theme.sf2"]);
});

test("the game's folder layout is where the bank files are looked for", async () => {
  const loaded = await loadAudioPlayerBanks(source({
    "Games/demo/Main/demo.gam": MAIN,
    "Games/demo/Media/theme.sf2": bank(),
    "Games/demo/Media/extra.sf3": bank(),
    "Media/loose.sf2": bank(),
  }, { main: "Games/demo/Main/demo.gam", projectFolder: "Games/demo" }));
  equal(loaded.author?.path, "Games/demo/Media/theme.sf2");
  deepEqual(loaded.project.map((candidate) => candidate.path), ["Games/demo/Media/extra.sf3", "Games/demo/Media/theme.sf2"]);
});

test("a SoundFont test offers every project MIDI song in the Media folder, and nothing else", async () => {
  const songs = await listAudioPlayerMidiSongs(source({
    "Main/demo.gam": MAIN,
    "Media/theme.mid": ascii("MThd"),
    "Media/sub/theme.MIDI": ascii("MThd"),
    "Media/voice.wav": ascii("RIFF"),
    "Media/bank.sf2": bank(),
    "Boards/outside.mid": ascii("MThd"),
  }));
  deepEqual(songs, [
    { path: "Media/sub/theme.MIDI", label: "theme.MIDI" },
    { path: "Media/theme.mid", label: "theme.mid" },
  ]);
});

test("the picker's inline preview reads the game's bank only when it can actually play", async () => {
  const wanted = bank();
  deepEqual(await readAuthorSoundFont(source({ "Main/demo.gam": MAIN, "Media/theme.sf2": wanted })), wanted);
  equal(await readAuthorSoundFont(source({ "Main/demo.gam": MAIN })), null);
  equal(await readAuthorSoundFont(source({ "Main/demo.gam": MAIN, "Media/theme.sf2": ascii("junk") })), null);
});
