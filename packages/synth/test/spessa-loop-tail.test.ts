// #4555: a looping MIDI voice keeps release tails sounding across the loop wrap
// (docs/spec/engine/audio-media.md#audio-midi-loop-wrap). The fixtures are authored here, not committed as games.
import { test } from "node:test";
import { ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeMidi } from "@tk-reawakened/core";
import { createSpessaMidiSource } from "../src/index.ts";
import type { SourceVoice } from "../src/index.ts";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const BANK_PATH = join(TEST_DIR, "../../../media/soundfonts/TK-16.sf2");
const BANK = new Uint8Array(readFileSync(BANK_PATH));
const OUTPUT_RATE_HZ = 22_050;
const MAX_BUFFER_SIZE = 256;
const PPQN = 480;
/** GM program 89 (TK Pad): a long release, so its tail outlives the loop point. */
const PAD = 89;
/** GK program 0 (TK Piano): a short decay, so a released note is silent before the loop point. */
const PIANO = 0;

type Event = readonly [tick: number, data: readonly number[]];

function variableLength(value: number): number[] {
  const bytes = [value & 0x7f];
  let rest = value >> 7;
  while (rest > 0) {
    bytes.unshift((rest & 0x7f) | 0x80);
    rest >>= 7;
  }
  return bytes;
}

/** A type-1 Standard MIDI File with one track and the default 120 BPM tempo. */
function midiFile(events: readonly Event[], endTick: number): Uint8Array {
  const track: number[] = [];
  let previous = 0;
  for (const [tick, data] of events) {
    track.push(...variableLength(tick - previous), ...data);
    previous = tick;
  }
  track.push(...variableLength(endTick - previous), 0xff, 0x2f, 0x00);
  const size = track.length;
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1,
    (PPQN >> 8) & 0xff, PPQN & 0xff,
    0x4d, 0x54, 0x72, 0x6b,
    (size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff,
    ...track,
  ]);
}

function open(bytes: Uint8Array): SourceVoice {
  const source = createSpessaMidiSource({ bank: BANK, maxBufferSize: MAX_BUFFER_SIZE });
  const opened = source.open(bytes, {
    outputRateHz: OUTPUT_RATE_HZ,
    bank: { source: "bundled", id: "tk-16", sha256: null },
  });
  if (!opened.ok) throw new Error(`TK-16 failed to open the authored MIDI: ${opened.error.code}: ${opened.error.detail}`);
  return opened.value;
}

/** One loop pass of this file, in output frames, from the core's own tick length. */
function passFrames(bytes: Uint8Array): number {
  const info = decodeMidi(bytes);
  if (!info.ok || info.value.lengthTicks === null) throw new Error("core did not decode the authored MIDI length");
  return Math.floor((info.value.lengthTicks * OUTPUT_RATE_HZ + 30) / 60);
}

function render(voice: SourceVoice, frames: number): Float32Array {
  const out = new Float32Array(frames);
  const left = new Float32Array(MAX_BUFFER_SIZE);
  const right = new Float32Array(MAX_BUFFER_SIZE);
  let offset = 0;
  while (offset < frames) {
    const count = Math.min(MAX_BUFFER_SIZE, frames - offset);
    voice.render(left, right, count);
    for (let i = 0; i < count; i++) out[offset + i] = ((left[i] ?? 0) + (right[i] ?? 0)) / 2;
    offset += count;
  }
  return out;
}

function rms(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

function peak(samples: Float32Array): number {
  let value = 0;
  for (const sample of samples) value = Math.max(value, Math.abs(sample));
  return value;
}

test("a release tail keeps sounding across the loop wrap", () => {
  const bytes = midiFile([[0, [0xc0, PAD]], [0, [0x90, 60, 100]], [460, [0x80, 60, 64]]], 480);
  const voice = open(bytes);
  voice.start(0, true);
  const first = render(voice, passFrames(bytes));
  const afterWrap = render(voice, MAX_BUFFER_SIZE * 8);
  const before = rms(first.subarray(-MAX_BUFFER_SIZE));
  const after = rms(afterWrap.subarray(0, MAX_BUFFER_SIZE));
  ok(before > 1e-3, `the pad must still be releasing at the loop point (rms ${before})`);
  ok(after > before * 0.5, `the release tail must survive the wrap (rms ${after} after, ${before} before)`);
});

test("a wrap with nothing sounding restarts the pass identically", () => {
  const bytes = midiFile([[0, [0xc0, PIANO]], [0, [0x90, 60, 100]], [240, [0x80, 60, 64]]], 480);
  const voice = open(bytes);
  voice.start(0, true);
  const first = render(voice, passFrames(bytes));
  const second = render(voice, passFrames(bytes));
  ok(rms(first.subarray(-MAX_BUFFER_SIZE)) < 1e-4, "the piano release must be over before the loop point");
  let onset = 0;
  for (let i = 0; i < MAX_BUFFER_SIZE; i++) onset = Math.max(onset, Math.abs((first[i] ?? 0) - (second[i] ?? 0)));
  ok(onset < 1e-6, `the second pass must start exactly as the first (largest difference ${onset})`);
  ok(Math.abs(rms(second) / rms(first) - 1) < 0.01, "both passes must carry the same energy");
});

test("a note still held at the wrap is released instead of droning", () => {
  const bytes = midiFile([[0, [0xc0, PAD]], [0, [0x90, 60, 100]]], 480);
  const voice = open(bytes);
  voice.start(0, true);
  const frames = passFrames(bytes);
  const first = render(voice, frames);
  const seam = render(voice, MAX_BUFFER_SIZE);
  ok(peak(seam) > peak(first.subarray(-MAX_BUFFER_SIZE)) * 0.5, "the held note must not be cut at the wrap");
  const levels: number[] = [];
  for (let pass = 0; pass < 7; pass++) levels.push(rms(render(voice, frames)));
  // Each pass re-triggers the held note; the wrap releases the previous one, so the level must plateau.
  const steady = levels[0] ?? 0;
  for (const level of levels) ok(level < steady * 1.5, `wrapped passes must not stack voices (${level} against ${steady})`);
});

test("a wrap under full polyphony steals voices without throwing", () => {
  const events: Event[] = [];
  for (let channel = 0; channel < 4; channel++) {
    events.push([0, [0xc0 | channel, PAD]]);
    for (let note = 0; note < 100; note++) events.push([0, [0x90 | channel, 20 + note, 100]]);
  }
  const bytes = midiFile(events, 96);
  const voice = open(bytes);
  voice.start(0, true);
  const frames = passFrames(bytes);
  for (let pass = 0; pass < 3; pass++) ok(peak(render(voice, frames)) > 1e-2, "the wrapped pass must keep sounding");
});

test("stop silences a wrapped loop completely", () => {
  const bytes = midiFile([[0, [0xc0, PAD]], [0, [0x90, 60, 100]]], 480);
  const voice = open(bytes);
  voice.start(0, true);
  render(voice, passFrames(bytes));
  voice.stop();
  ok(peak(render(voice, MAX_BUFFER_SIZE * 8)) === 0, "stop must silence the release tail too");
});
