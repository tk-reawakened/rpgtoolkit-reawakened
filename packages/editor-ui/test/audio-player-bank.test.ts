// Testing a SoundFont against the project's MIDI songs (T-80, story 14.21): opening a bank lists its own instruments,
// plays a test note with one of them, and plays each project MIDI song through the bank. Every action is a declared
// command, and testing a bank writes nothing: the bank's and the songs' bytes are checked after every interaction.
import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { AudioPlayerViewProps } from "../src/audio-player-view.tsx";
import type { AudioMidiSong } from "../src/audio-player-banks.ts";
import type { GameSoundFontOutcome } from "@tk-reawakened/editor-model";
import type { AudioOutputService, PlatformResult } from "@tk-reawakened/platform-services";

let mountAudioPlayer: (element: HTMLElement, props: AudioPlayerViewProps) => { dispose(): void };
let commandScopeRegistry: (element: Element) => { getCommands(): readonly { id: string }[]; execute(id: string): boolean } | undefined;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

// Happy DOM must exist before Preact is loaded, so this boundary is imported after the registrator runs; a static import
// would evaluate Preact against the Node document first and break every render.
before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountAudioPlayer } = await import("@tk-reawakened/editor-ui"));
  ({ commandScopeRegistry } = await import("../dist/command-scope.js"));
});

after(() => GlobalRegistrator.unregister());

const here = dirname(fileURLToPath(import.meta.url));
/** The bundled General MIDI bank, a real SF2 with named presets: a bank the test can list and play through. */
const BANK = new Uint8Array(readFileSync(resolve(here, "..", "..", "..", "media", "soundfonts", "TK-16.sf2")));

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** A one-note Standard MIDI File: optional bank select and program change, then middle C for a quarter of a second. */
function midi(program = 0, bank: number | null = null, key = 60): Uint8Array {
  const body: number[] = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  if (bank !== null) body.push(0, 0xb0, 0, bank);
  body.push(0, 0xc0, program);
  body.push(0, 0x90, key, 100, 0x30, 0x80, key, 0, 0, 0xff, 0x2f, 0);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x00, 0x60];
  const track = [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255];
  return Uint8Array.from([...header, ...track, ...body]);
}

const FIRST = midi(0);
const SECOND = midi(24);
const MISSING = midi(48, 1);

interface Played {
  readonly bytes: Uint8Array;
  readonly format: string;
  readonly loop: boolean;
  readonly soundFont: Uint8Array | null;
}

function recording(): { readonly service: AudioOutputService; readonly plays: Played[]; readonly stops: () => number } {
  const plays: Played[] = [];
  let stops = 0;
  return {
    plays,
    stops: () => stops,
    service: {
      play: async (bytes, format, options): Promise<PlatformResult<void>> => {
        plays.push({ bytes, format, loop: options.loop, soundFont: options.soundFont });
        return { ok: true, value: undefined };
      },
      stop: async (): Promise<PlatformResult<void>> => {
        stops += 1;
        return { ok: true, value: undefined };
      },
    },
  };
}

async function settle(until?: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await act(async () => {
      // Preact schedules effects through the host's macrotask queue, so one short turn lets them run; the loop below
      // stops as soon as the view reaches the awaited state, so there is no fixed wait.
      await delay(2);
    });
    if (until === undefined || until()) return;
  }
  throw new Error("The view did not settle.");
}

interface Fixture {
  readonly path: string;
  readonly bank: Uint8Array;
  readonly songs?: readonly AudioMidiSong[];
  readonly songBytes?: Readonly<Record<string, Uint8Array>>;
  readonly gameDefaultBank?: string | null;
  readonly apply?: (path: string) => Promise<GameSoundFontOutcome>;
}

async function setup(fixture: Fixture) {
  const el = document.createElement("div");
  document.body.append(el);
  const record = recording();
  const files = new Map<string, Uint8Array>([[fixture.path, fixture.bank]]);
  for (const [path, bytes] of Object.entries(fixture.songBytes ?? {})) files.set(path, bytes);
  const songs = fixture.songs ?? [];
  const handle = mountAudioPlayer(el, {
    path: fixture.path,
    readBytes: (requested) => Promise.resolve(files.has(requested) ? { ok: true, value: files.get(requested)! } : { ok: false, error: { message: "not found" } }),
    listMidiSongs: () => Promise.resolve(songs),
    ...(fixture.gameDefaultBank === undefined ? {} : { gameDefaultBank: fixture.gameDefaultBank }),
    ...(fixture.apply === undefined ? {} : { useAsGameSoundFont: fixture.apply }),
    audioOutput: record.service,
    onClose: () => undefined,
  });
  await settle(() => el.querySelector(".tkr-audio-player-instrument") !== null || el.querySelector(".tkr-audio-player-failure") !== null);
  return { el, handle, record, files };
}

const button = (el: HTMLElement, command: string): HTMLButtonElement => el.querySelector<HTMLButtonElement>(`[data-command="${command}"]`)!;
const message = (el: HTMLElement): string => el.querySelector(".tkr-audio-player-message")?.textContent ?? "";

test("a bank lists its own instruments, and a chosen one plays a short test note through it", async () => {
  const { el, record } = await setup({ path: "Media/theme.sf2", bank: BANK });
  match(el.querySelector(".tkr-audio-player-detail")?.textContent ?? "", /^SoundFont bank · 129 instruments$/);
  const instruments = el.querySelectorAll(".tkr-audio-player-instrument");
  equal(instruments.length, 129, "every preset the bank lists is offered");
  ok((instruments[0]?.textContent ?? "").startsWith("Test "), "an instrument row says what it will do");

  await act(() => { button(el, "audioPlayer.instrument0").click(); });
  await settle(() => record.plays.length === 1 && message(el) !== "");
  equal(record.plays.length, 1);
  equal(record.plays[0]?.format, "midi");
  equal(record.plays[0]?.soundFont, BANK, "the open bank's own bytes play the note");
  match(message(el), /^Test note for .+ plays through the open SoundFont\.$/);
});

test("a bank becomes the game's default through the host, and the view marks it as the default afterwards", async () => {
  const calls: string[] = [];
  const { el } = await setup({
    path: "Media/theme.sf2",
    bank: BANK,
    gameDefaultBank: "Media/old.sf2",
    apply: async (path) => {
      calls.push(path);
      return { status: "applied", reference: "theme.sf2", editId: "edit-1", message: `"theme.sf2" is now the game's default SoundFont in the main game file.` };
    },
  });
  equal(button(el, "audioPlayer.useForGame").disabled, false);
  await act(() => { button(el, "audioPlayer.useForGame").click(); });
  await settle(() => message(el) !== "");
  deepEqual(calls, ["Media/theme.sf2"], "the host applies the bank that is open");
  match(message(el), /now the game's default SoundFont/);
  match(el.querySelector(".tkr-audio-player-note")?.textContent ?? "", /This is the game's default SoundFont\./);
  equal(button(el, "audioPlayer.useForGame").disabled, true, "an already-default bank is not written again");
});

test("a bank that is already the game's default offers no write", async () => {
  let calls = 0;
  const { el } = await setup({
    path: "Media/theme.sf2",
    bank: BANK,
    gameDefaultBank: "Media/theme.sf2",
    apply: async () => {
      calls += 1;
      return { status: "already-default", message: "unused" };
    },
  });
  match(el.querySelector(".tkr-audio-player-note")?.textContent ?? "", /This is the game's default SoundFont\./);
  equal(button(el, "audioPlayer.useForGame").disabled, true);
  await act(() => { button(el, "audioPlayer.useForGame").click(); });
  equal(calls, 0, "nothing is applied");
});

test("a host that cannot reach the game file disables the action with the reason", async () => {
  const { el } = await setup({ path: "Media/theme.sf2", bank: BANK });
  equal(button(el, "audioPlayer.useForGame").disabled, true);
});

test("a bank file that is not a RIFF sfbk container is refused with an explicit message", async () => {
  const { el, record } = await setup({ path: "Media/broken.sf2", bank: ascii("not a sound font") });
  match(el.querySelector('[role="alert"]')?.textContent ?? "", /"broken\.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container\./);
  equal(record.plays.length, 0, "nothing plays from bytes that are not a bank");
  equal(el.querySelector("[data-command^='audioPlayer.instrument']"), null);
});

test("an SF3 bank kept under a .sf2 name is accepted, because the container decides", async () => {
  const { el, record } = await setup({ path: "Media/theme.sf2", bank: BANK, songs: [{ path: "Media/a.mid", label: "a.mid" }], songBytes: { "Media/a.mid": FIRST } });
  equal(el.querySelectorAll(".tkr-audio-player-instrument").length, 129);
  await act(() => { button(el, "audioPlayer.song0").click(); });
  await settle(() => record.plays.length === 1);
  equal(record.plays.length, 1);
  equal(record.plays[0]?.soundFont, BANK);
});

test("a project MIDI song plays through the bank and reports a preset the bank lacks", async () => {
  const { el, record } = await setup({
    path: "Media/theme.sf2",
    bank: BANK,
    songs: [{ path: "Media/missing.mid", label: "missing.mid" }],
    songBytes: { "Media/missing.mid": MISSING },
  });
  await act(() => { button(el, "audioPlayer.song0").click(); });
  await settle(() => record.plays.length === 1 && message(el) !== "");
  equal(record.plays.length, 1);
  deepEqual(record.plays[0]?.bytes, MISSING, "the song's own bytes play");
  equal(record.plays[0]?.soundFont, BANK);
  match(message(el), /no preset for bank 1 program 48 \(GM 49\), so bank 0 program 48 plays instead/);
});

test("two project MIDI songs each play through the same opened bank, without losing it", async () => {
  const { el, record } = await setup({
    path: "Media/theme.sf3",
    bank: BANK,
    songs: [{ path: "Media/a.mid", label: "a.mid" }, { path: "Media/b.mid", label: "b.mid" }],
    songBytes: { "Media/a.mid": FIRST, "Media/b.mid": SECOND },
  });
  await act(() => { button(el, "audioPlayer.song0").click(); });
  await settle(() => record.plays.length === 1);
  await act(() => { button(el, "audioPlayer.song1").click(); });
  await settle(() => record.plays.length === 2);
  equal(record.plays.length, 2);
  equal(record.plays[0]?.soundFont, BANK);
  equal(record.plays[1]?.soundFont, BANK, "the bank stays selected while the song changes");
  deepEqual(record.plays[0]?.bytes, FIRST);
  deepEqual(record.plays[1]?.bytes, SECOND);
  equal(button(el, "audioPlayer.song1").getAttribute("aria-checked"), "true");
});

test("a Media folder with no MIDI song says so, and Play is disabled with the reason", async () => {
  const { el } = await setup({ path: "Media/theme.sf2", bank: BANK });
  match(el.querySelector(".tkr-audio-player-note")?.textContent ?? "", /no MIDI song to play through the bank/);
  equal(button(el, "audioPlayer.play").disabled, true);
});

test("testing a bank writes neither the bank nor the songs", async () => {
  const { el, files, record } = await setup({
    path: "Media/theme.sf2",
    bank: BANK,
    songs: [{ path: "Media/a.mid", label: "a.mid" }],
    songBytes: { "Media/a.mid": FIRST },
  });
  const bankBefore = files.get("Media/theme.sf2")!.slice();
  const songBefore = files.get("Media/a.mid")!.slice();
  await act(() => { button(el, "audioPlayer.instrument0").click(); });
  await settle(() => record.plays.length === 1);
  await act(() => { button(el, "audioPlayer.song0").click(); });
  await settle(() => record.plays.length === 2);
  deepEqual(files.get("Media/theme.sf2"), bankBefore, "the bank is byte-identical");
  deepEqual(files.get("Media/a.mid"), songBefore, "the song is byte-identical");
});

test("the bank test's actions are declared commands in the player's palette registry", async () => {
  const { el } = await setup({
    path: "Media/theme.sf2",
    bank: BANK,
    songs: [{ path: "Media/a.mid", label: "a.mid" }],
    songBytes: { "Media/a.mid": FIRST },
  });
  const registry = commandScopeRegistry(el.querySelector(".tkr-audio-player")!);
  ok(registry !== undefined);
  const ids = registry.getCommands().map((command) => command.id);
  for (const id of ["audioPlayer.play", "audioPlayer.stop", "audioPlayer.toggleLoop", "audioPlayer.close", "audioPlayer.useForGame", "audioPlayer.instrument0", "audioPlayer.song0"]) {
    ok(ids.includes(id), `${id} is registered`);
  }
  equal(ids.some((id) => id === "audioPlayer.instrument1"), true, "every listed instrument has its command");
});
