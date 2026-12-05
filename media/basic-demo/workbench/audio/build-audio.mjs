// Rebuilds every BASIC DEMO! music cue and sound effect from source, deterministically.
//
//   node media/basic-demo/workbench/audio/build-audio.mjs            write Media/music/*.mid and Media/sfx/*.wav
//   node media/basic-demo/workbench/audio/build-audio.mjs --check    fail if any committed file differs from a rebuild
//
// Output depends only on the scripts in lib/ (integer MIDI arithmetic and V8's IEEE-754 maths), so two runs agree.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CUES } from "./lib/cues.mjs";
import { EFFECTS, renderEffect, wavBytes } from "./lib/sfx.mjs";
import { GAINS } from "./gains.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const check = process.argv.includes("--check");

/** Every file this build owns, as [project-relative path, bytes]. */
export function build() {
  const files = [];
  for (const cue of CUES) {
    const score = cue.build();
    files.push([`Media/music/${cue.id}.mid`, score.toMidi(GAINS[cue.id] ?? {}), score]);
  }
  for (const effect of EFFECTS) files.push([`Media/sfx/${effect.id}.wav`, wavBytes(renderEffect(effect)), null]);
  return files;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let stale = 0;
  for (const [path, bytes] of build()) {
    const target = join(root, path);
    if (check) {
      if (!existsSync(target) || !Buffer.from(bytes).equals(readFileSync(target))) {
        console.error(`differs: ${path}`);
        stale += 1;
      }
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
      console.log(`wrote ${path} (${bytes.length} bytes)`);
    }
  }
  if (stale > 0) process.exit(1);
}
