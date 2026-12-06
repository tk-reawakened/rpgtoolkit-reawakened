/** Write the effect `.anm` clips through the project's animation writer (same recipe as the character clips). */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAnimation } from "@tk-reawakened/core";

const here = fileURLToPath(new URL(".", import.meta.url));
const destinationRoot = resolve(process.argv[2] ?? resolve(here, ".anm-scratch"));
const specification = JSON.parse(readFileSync(resolve(here, "clips.json"), "utf8"));
const [width, height] = specification.canvas;
for (const clip of specification.clips) {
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
  if (!result.ok) {
    throw new Error(`Cannot write ${clip.file}: ${result.error.message}`);
  }
  const destination = resolve(destinationRoot, "Misc", clip.file);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, result.value);
}
