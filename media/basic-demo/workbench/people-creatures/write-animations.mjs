/**
 * Write the family's `.anm` clips from clips.json through the project format writer.
 *
 * Run from the repository root after `python3 build.py`:
 *   node media/basic-demo/workbench/people-creatures/write-animations.mjs
 * Node strips the TypeScript types as it loads the core sources, so no build is needed.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAnimation } from "../../../../packages/core/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const specification = JSON.parse(readFileSync(resolve(here, "clips.json"), "utf8"));
let count = 0;
for (const clip of specification.clips) {
  const [width, height] = clip.canvas;
  const result = writeAnimation({
    magic: "RPGTLKIT ANIM",
    major: 2,
    minor: 3,
    width,
    height,
    frames: clip.frames.map((image) => ({
      image,
      transparent: { r: 255, g: 0, b: 255 },
      sound: "",
    })),
    delay: clip.delay,
    residue: new Uint8Array(),
  });
  if (!result.ok) throw new Error(`Cannot write ${clip.file}: ${result.error.message}`);
  const destination = resolve(archive, "Misc", clip.file);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, result.value);
  count += 1;
}
console.log(`${count} clips written`);
