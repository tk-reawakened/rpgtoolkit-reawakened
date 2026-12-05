// Measures the BASIC DEMO! music cues and sound effects through the shipped audio path: the core `AudioInfo` decoders
// for each file's length, then the runner-side sources (SpessaSynth with the bundled TK-16 Classic SoundFont for MIDI,
// the PCM source for WAV) rendering at the player's 48 kHz output rate. Used by starter-audio.test.ts and by
// starter-audio-report.ts, which writes the committed measurement record.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeMidi, decodeWav } from "@tk-reawakened/core";
import { BUNDLED_BANK, createPcmSource, createSpessaMidiSource } from "../src/index.ts";
import type { SourceVoice } from "../src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, "..", "..", "..");
export const FAMILY_ROOT = join(REPO_ROOT, "media", "basic-demo");
export const OUTPUT_RATE_HZ = 48_000;
const CHUNK = 512;

export type Measurement = {
  readonly lengthTicks: number;
  readonly seconds: number;
  readonly peak: number;
  readonly peakDb: number;
  /** RMS over the whole file, in dBFS. */
  readonly rmsDb: number;
  /** The loudest 400 ms window's RMS, in dBFS: what a listener perceives as the level of the busiest part. */
  readonly loudestWindowDb: number;
  /** Samples at or beyond full scale. */
  readonly clipped: number;
  readonly dcOffset: number;
  /** Peak of the last 0.5 ms before the end/loop point, in dBFS: a loud tail means a click at the seam or the end. */
  readonly tailPeakDb: number;
  /** Seconds before the first sample above -60 dBFS. */
  readonly leadSilence: number;
};

export type LoopMeasurement = Measurement & {
  /** The first two seconds of the second pass have the first pass's loudness shape (every 400 ms window within 2 dB). */
  readonly secondPassRepeats: boolean;
  /** The largest sample-to-sample step across the wrap, against the largest step in the 100 ms before it. */
  readonly seamStep: number;
  readonly precedingMaxStep: number;
};

const db = (x: number): number => (x <= 1e-9 ? -180 : 20 * Math.log10(x));

export function bank(): Uint8Array {
  return new Uint8Array(readFileSync(join(REPO_ROOT, "media", "soundfonts", "TK-16.sf2")));
}

function renderVoice(voice: SourceVoice, frames: number): Float32Array {
  const mono = new Float32Array(frames);
  const left = new Float32Array(CHUNK);
  const right = new Float32Array(CHUNK);
  for (let at = 0; at < frames; at += CHUNK) {
    const count = Math.min(CHUNK, frames - at);
    voice.render(left, right, count);
    for (let i = 0; i < count; i += 1) mono[at + i] = ((left[i] ?? 0) + (right[i] ?? 0)) / 2;
  }
  return mono;
}

function stats(samples: Float32Array, frames: number, lengthTicks: number): Measurement {
  let peak = 0;
  let sum = 0;
  let sumSquares = 0;
  let clipped = 0;
  let first = -1;
  for (let i = 0; i < frames; i += 1) {
    const v = samples[i] ?? 0;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped += 1;
    if (first < 0 && a > 0.001) first = i;
    sum += v;
    sumSquares += v * v;
  }
  const window = Math.round(0.4 * OUTPUT_RATE_HZ);
  let loudest = 0;
  for (let start = 0; start + window <= frames; start += window / 2) {
    let acc = 0;
    for (let i = start; i < start + window; i += 1) acc += (samples[i] ?? 0) ** 2;
    loudest = Math.max(loudest, Math.sqrt(acc / window));
  }
  if (frames < window) loudest = Math.sqrt(sumSquares / Math.max(1, frames));
  let tail = 0;
  for (let i = Math.max(0, frames - Math.round(0.0005 * OUTPUT_RATE_HZ)); i < frames; i += 1) tail = Math.max(tail, Math.abs(samples[i] ?? 0));
  return {
    lengthTicks,
    seconds: frames / OUTPUT_RATE_HZ,
    peak,
    peakDb: db(peak),
    rmsDb: db(Math.sqrt(sumSquares / Math.max(1, frames))),
    loudestWindowDb: db(loudest),
    clipped,
    dcOffset: sum / Math.max(1, frames),
    tailPeakDb: db(tail),
    leadSilence: first < 0 ? frames / OUTPUT_RATE_HZ : first / OUTPUT_RATE_HZ,
  };
}

/** Length per the core decoder, which the player must agree with. */
export function midiTicks(bytes: Uint8Array): number {
  const info = decodeMidi(bytes);
  if (!info.ok || info.value.lengthTicks === null) throw new Error("core AudioInfo rejected the MIDI file");
  return info.value.lengthTicks;
}

export function wavTicks(bytes: Uint8Array): number {
  const info = decodeWav(bytes);
  if (!info.ok || info.value.lengthTicks === null) throw new Error("core AudioInfo rejected the WAV file");
  return info.value.lengthTicks;
}

const frameCount = (ticks: number): number => Math.max(1, Math.floor((ticks * OUTPUT_RATE_HZ + 30) / 60));

/** Render a cue once, or (loop) twice through its wrap, through the shipped MIDI source and the TK-16 bank. */
export function measureMidi(bytes: Uint8Array, loop: boolean): LoopMeasurement {
  const ticks = midiTicks(bytes);
  const frames = frameCount(ticks);
  const source = createSpessaMidiSource({ bank: bank(), maxBufferSize: CHUNK });
  const opened = source.open(bytes, { outputRateHz: OUTPUT_RATE_HZ, bank: BUNDLED_BANK });
  if (!opened.ok) throw new Error(`MIDI source failed: ${opened.error.code}: ${opened.error.detail}`);
  const voice = opened.value;
  voice.start(0, loop);
  // A loop is rendered once plus two seconds of the next pass: enough to cover the wrap and the restart.
  const total = loop ? frames + 2 * OUTPUT_RATE_HZ : frames;
  const samples = renderVoice(voice, total);
  if (!loop && !voice.ended) throw new Error("a one-shot cue did not end at its AudioInfo length");
  const first = stats(samples, frames, ticks);
  let secondPassRepeats = true;
  let seamStep = 0;
  let precedingMaxStep = 0;
  if (loop) {
    // The wrap rebuilds the synth, so pass two restarts from the same state; compare the loudness shape of the first
    // two seconds of each pass in 400 ms windows (a host's render block size moves a note start by up to one block, so compare energy, not samples).
    const window = Math.round(0.4 * OUTPUT_RATE_HZ);
    for (let start = 0; start < 2 * OUTPUT_RATE_HZ; start += window) {
      let a = 0;
      let b = 0;
      for (let i = start; i < start + window; i += 1) {
        a += (samples[i] ?? 0) ** 2;
        b += (samples[frames + i] ?? 0) ** 2;
      }
      const rmsA = Math.sqrt(a / window);
      const rmsB = Math.sqrt(b / window);
      if (Math.max(rmsA, rmsB) > 0.003 && Math.abs(db(rmsA) - db(rmsB)) > 2) secondPassRepeats = false;
    }
    seamStep = Math.abs((samples[frames] ?? 0) - (samples[frames - 1] ?? 0));
    for (let i = frames - Math.round(0.1 * OUTPUT_RATE_HZ); i < frames; i += 1) precedingMaxStep = Math.max(precedingMaxStep, Math.abs((samples[i] ?? 0) - (samples[i - 1] ?? 0)));
  }
  return { ...first, secondPassRepeats, seamStep, precedingMaxStep };
}

/** Render a WAV effect through the shipped PCM source at the player's output rate. */
export function measureWav(bytes: Uint8Array): Measurement {
  const ticks = wavTicks(bytes);
  const source = createPcmSource();
  const opened = source.open(bytes, { outputRateHz: OUTPUT_RATE_HZ, bank: null });
  if (!opened.ok) throw new Error(`PCM source failed: ${opened.error.code}: ${opened.error.detail}`);
  const voice = opened.value;
  voice.start(0, false);
  // The tick length is the sample count rounded to the nearest 1/60 s, so the voice can run a few milliseconds past it.
  // Render until the voice ends and measure everything it played.
  const maxFrames = frameCount(ticks) + Math.round(OUTPUT_RATE_HZ / 30);
  const left = new Float32Array(CHUNK);
  const right = new Float32Array(CHUNK);
  const played: number[] = [];
  while (!voice.ended && played.length < maxFrames) {
    voice.render(left, right, CHUNK);
    for (let i = 0; i < CHUNK; i += 1) played.push(((left[i] ?? 0) + (right[i] ?? 0)) / 2);
  }
  if (!voice.ended) throw new Error("PCM voice did not end within a tick of its AudioInfo length");
  const samples = Float32Array.from(played);
  let frames = samples.length;
  while (frames > 0 && samples[frames - 1] === 0) frames -= 1;
  return stats(samples, frames, ticks);
}

export function readFamily(path: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FAMILY_ROOT, path)));
}
