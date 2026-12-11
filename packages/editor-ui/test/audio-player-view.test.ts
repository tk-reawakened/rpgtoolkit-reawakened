// The read-only audio player (T-80, story 14.17) over the real model, under the DOM shim the other editor views use.
// Playback is proved against a recording host output; the file bytes are checked after every interaction, because the
// player is read-only: opening it, playing or choosing a bank must leave the asset exactly as it was.
import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { AudioOutputService, PlatformResult } from "@tk-reawakened/platform-services";
import { MP3_LOOP_BEST_EFFORT_TEXT, type AudioPlayerBanksInput } from "@tk-reawakened/editor-model";

let mountAudioPlayer: typeof import("../src/mount.ts")["mountAudioPlayer"];
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountAudioPlayer } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

async function settle(until?: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
    if (until === undefined || until()) return;
  }
  throw new Error("The view did not settle.");
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** The authored audio fixtures the admission tests use, read from the neighbouring package's test tree. */
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../editor-model/test/fixtures/audio/${name}`, import.meta.url)));

/** A PCM 16-bit mono WAV: `frames` sample frames at 8000 Hz, with a valid `fmt ` and `data` chunk. */
function wav(frames = 800): Uint8Array {
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  for (const [offset, tag] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) bytes.set(ascii(tag), offset);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16_000, true);
  view.setUint32(40, frames * 2, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  return bytes;
}

// A hand-authored Standard MIDI File, format 0: one beat at the default tempo, division 96, so 30 ticks.
const MIDI = new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107, 0, 0, 0, 12, 0, 144, 60, 100, 96, 128, 60, 0, 0, 255, 47, 0]);

const BANK_A = Uint8Array.from(ascii("RIFF\u0010\u0000\u0000\u0000sfbk-bank-a"));
const BANK_B = Uint8Array.from(ascii("RIFF\u0010\u0000\u0000\u0000sfbk-bank-b"));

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

const BANK = (path: string, bytes: Uint8Array | null = BANK_A): AudioPlayerBanksInput["author"] => ({ path, bytes, problem: null });

async function setup(options: {
  readonly path?: string;
  readonly bytes?: Uint8Array;
  readonly banks?: AudioPlayerBanksInput;
  readonly output?: AudioOutputService;
  readonly read?: () => Promise<{ readonly ok: true; readonly value: Uint8Array } | { readonly ok: false; readonly error: { readonly message: string } }>;
  readonly clock?: { at: number };
} = {}) {
  const el = document.createElement("div");
  document.body.append(el);
  const record = recording();
  const bytes = options.bytes ?? wav();
  let closes = 0;
  const clock = options.clock ?? { at: 0 };
  const handle = mountAudioPlayer(el, {
    path: options.path ?? "Media/tone.wav",
    readBytes: options.read ?? (() => Promise.resolve({ ok: true, value: bytes })),
    ...(options.banks === undefined ? {} : { loadBanks: () => Promise.resolve(options.banks!) }),
    audioOutput: options.output ?? record.service,
    onClose: () => { closes += 1; },
    now: () => clock.at,
  });
  await settle(() => el.querySelector(".tkr-audio-player-body") !== null || el.querySelector(".tkr-audio-player-failure") !== null);
  return { el, handle, record, bytes, closes: () => closes, clock };
}

const button = (el: HTMLElement, command: string): HTMLButtonElement => el.querySelector<HTMLButtonElement>(`[data-command="${command}"]`)!;
const position = (el: HTMLElement): string => el.querySelector(".tkr-audio-player-position")?.textContent ?? "";

test("a WAV shows its own name, format and length, and plays, stops and reports position without changing it", async () => {
  const { el, record, bytes, clock } = await setup();
  const before = bytes.slice();
  equal(el.querySelector(".tkr-audio-player-name")?.textContent, "tone.wav");
  match(el.querySelector(".tkr-audio-player-detail")?.textContent ?? "", /^WAV · 8 kHz · mono · 0\.10 s \(6 ticks\)$/);
  equal(position(el), "0.00 s (0 ticks) of 0.10 s (6 ticks)");
  equal(el.querySelector(".tkr-audio-player-banks"), null, "a WAV has no bank choice");

  await act(() => { button(el, "audioPlayer.play").click(); });
  equal(record.plays.length, 1);
  equal(record.plays[0]?.format, "wav");
  equal(record.plays[0]?.loop, false);
  equal(record.plays[0]?.soundFont, null);

  clock.at = 50;
  await settle(() => position(el).startsWith("0.05 s"));
  equal(position(el), "0.05 s (3 ticks) of 0.10 s (6 ticks)");

  await act(() => { button(el, "audioPlayer.stop").click(); });
  equal(record.stops(), 1);
  equal(position(el), "0.00 s (0 ticks) of 0.10 s (6 ticks)");
  deepEqual(bytes, before, "playing and stopping write nothing");
});

test("a MIDI previews the game's default bank and audibly moves to another project bank", async () => {
  const banks: AudioPlayerBanksInput = {
    author: BANK("Media/theme.sf2", BANK_A),
    project: [{ path: "Media/other.sf3", bytes: BANK_B, problem: null }],
  };
  const { el, record, bytes } = await setup({ path: "Media/theme.mid", bytes: MIDI, banks });
  const before = bytes.slice();
  await settle(() => el.querySelector('[data-bank="author:Media/theme.sf2"]') !== null);
  equal(button(el, "audioPlayer.bank0").getAttribute("aria-checked"), "true", "the game's own bank is the default");
  match(el.querySelector(".tkr-audio-player-detail")?.textContent ?? "", /^MIDI · 0\.50 s \(30 ticks\)$/);
  equal(el.querySelector(".tkr-audio-player-note"), null);

  await act(() => { button(el, "audioPlayer.play").click(); });
  equal(record.plays[0]?.format, "midi");
  deepEqual(record.plays[0]?.soundFont, BANK_A);

  await act(() => { button(el, "audioPlayer.stop").click(); });
  await act(() => { button(el, "audioPlayer.bank1").click(); });
  equal(button(el, "audioPlayer.bank1").getAttribute("aria-checked"), "true");
  equal(record.plays.length, 1, "choosing a bank while stopped does not start a sound");
  await act(() => { button(el, "audioPlayer.play").click(); });
  equal(record.plays.length, 2);
  deepEqual(record.plays[1]?.soundFont, BANK_B, "the same MIDI plays through the chosen project bank");
  deepEqual(bytes, before, "choosing a bank writes nothing");
});

test("an author bank that cannot be used is listed disabled, the bundled bank plays, and the fallback is said", async () => {
  const banks: AudioPlayerBanksInput = {
    author: { path: "Media/theme.sf2", bytes: null, problem: '"theme.sf2" is not a SoundFont bank: its bytes are not a RIFF sfbk container.' },
    project: [],
  };
  const { el, record } = await setup({ path: "Media/theme.mid", bytes: MIDI, banks });
  await settle(() => el.querySelector(".tkr-audio-player-note") !== null);
  equal(button(el, "audioPlayer.bank1").getAttribute("aria-checked"), "true", "the bundled bank is the default");
  equal(button(el, "audioPlayer.bank0").disabled, true);
  match(el.querySelector(".tkr-audio-player-note")?.textContent ?? "", /bundled bank plays instead.*not a SoundFont bank/);

  await act(() => { button(el, "audioPlayer.play").click(); });
  equal(record.plays[0]?.soundFont, null, "the host's bundled bank plays");
});

test("turning Loop on while a sound plays restarts it with looping on", async () => {
  const { el, record, clock } = await setup();
  await act(() => { button(el, "audioPlayer.play").click(); });
  equal(record.plays[0]?.loop, false);
  clock.at = 50;
  await settle(() => position(el).startsWith("0.05 s"));

  await act(() => { button(el, "audioPlayer.toggleLoop").click(); });
  equal(record.plays.length, 2);
  equal(record.plays[1]?.loop, true);
  equal(button(el, "audioPlayer.toggleLoop").getAttribute("aria-pressed"), "true");
  equal(position(el), "0.00 s (0 ticks) of 0.10 s (6 ticks)", "the restart begins at the start");
});

test("a file that cannot be read, or is not audio, is refused with the reason", async () => {
  const missing = await setup({ read: () => Promise.resolve({ ok: false, error: { message: "this host says no" } }) });
  match(missing.el.querySelector('[role="alert"]')?.textContent ?? "", /could not be read: this host says no/);

  const notAudio = await setup({ path: "Media/not.wav", bytes: ascii("plain text") });
  match(notAudio.el.querySelector('[role="alert"]')?.textContent ?? "", /cannot be played: No decoder accepts these bytes/);
  ok(notAudio.el.querySelector('[data-command="audioPlayer.play"]') === null, "there is nothing to play");
});

test("an MP3 plays with its loop note and other compressed formats play without one (14.16)", async () => {
  const mp3Bytes = fixture("tiny.mp3");
  const mp3 = await setup({ path: "Media/song.mp3", bytes: mp3Bytes });
  const before = mp3Bytes.slice();
  equal(mp3.el.querySelector(".tkr-audio-player-name")?.textContent, "song.mp3");
  equal(mp3.el.querySelector(".tkr-audio-player-detail")?.textContent, "MP3 · 44.1 kHz · mono · 0.10 s (6 ticks)");
  equal(mp3.el.querySelector(".tkr-audio-player-note")?.textContent, MP3_LOOP_BEST_EFFORT_TEXT);
  equal(mp3.el.querySelector(".tkr-audio-player-banks"), null, "an MP3 has no bank choice");
  await act(() => { button(mp3.el, "audioPlayer.play").click(); });
  equal(mp3.record.plays[0]?.format, "mp3");
  equal(mp3.record.plays[0]?.soundFont, null);
  await act(() => { button(mp3.el, "audioPlayer.stop").click(); });
  equal(mp3.record.stops(), 1);
  deepEqual(mp3Bytes, before, "the MP3's bytes are unchanged by previewing it");

  for (const row of [
    { name: "tiny.opus", label: "Opus", format: "opus" },
    { name: "tiny.ogg", label: "Vorbis", format: "vorbis" },
    { name: "tiny.flac", label: "FLAC", format: "flac" },
  ] as const) {
    const other = await setup({ path: `Media/${row.name}`, bytes: fixture(row.name) });
    ok(other.el.querySelector(".tkr-audio-player-detail")?.textContent?.startsWith(`${row.label} · `), row.name);
    equal(other.el.querySelector(".tkr-audio-player-note"), null, row.name);
    await act(() => { button(other.el, "audioPlayer.play").click(); });
    equal(other.record.plays[0]?.format, row.format, row.name);
    await act(() => { button(other.el, "audioPlayer.stop").click(); });
    equal(other.record.stops(), 1, row.name);
  }
});

test("the player's Close action is its declared command and reports back to the host", async () => {
  const { el, closes } = await setup();
  await act(() => { button(el, "audioPlayer.close").click(); });
  equal(closes(), 1);
});
