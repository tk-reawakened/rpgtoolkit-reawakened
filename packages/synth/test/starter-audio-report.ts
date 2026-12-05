// Writes media/basic-demo/music-sound-title/reports/audio-levels.json from the shipped audio path.
//   node packages/synth/test/starter-audio-report.ts
// The record is the evidence behind the per-cue gains in media/basic-demo/workbench/audio/gains.mjs.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { FAMILY_ROOT, OUTPUT_RATE_HZ, measureMidi, measureWav, readFamily } from "./starter-audio-measure.ts";
import { CUES, EFFECTS } from "./starter-audio-table.ts";

const round = (x: number, digits = 2): number => Math.round(x * 10 ** digits) / 10 ** digits;
const clean = (record: Record<string, number | boolean>): Record<string, number | boolean> =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, typeof value === "number" ? round(value, key === "dcOffset" ? 6 : key.endsWith("Step") ? 4 : 2) : value]));

const cues: Record<string, unknown> = {};
for (const cue of CUES) {
  const m = measureMidi(readFamily(`Media/music/${cue.id}.mid`), cue.loop);
  cues[cue.id] = clean({ ...m });
}
const effects: Record<string, unknown> = {};
for (const effect of EFFECTS) {
  effects[effect.id] = clean({ ...measureWav(readFamily(`Media/sfx/${effect.id}.wav`)) });
}
const record = {
  path: "Rendered through packages/synth: SpessaSynth + media/soundfonts/TK-16.sf2 for MIDI, the PCM source for WAV; core decodeMidi/decodeWav for lengths.",
  outputRateHz: OUTPUT_RATE_HZ,
  cues,
  effects,
};
const target = join(FAMILY_ROOT, "music-sound-title", "reports", "audio-levels.json");
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`);
