/**
 * Show one reference-guided candidate in the real stock battle slot, at 1x, next to the existing art.
 * Writes proof/candidate-hero-fight/screen-<variant>.png for each staged fight stance.
 *
 *   node media/basic-demo/workbench/people-creatures/candidate-proof.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAnimation } from "../../../../packages/core/src/index.ts";
import { awaitMenu, bootUiRig } from "../../../../packages/core/test/battle-ui-rig.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const out = join(here, "proof", "candidate-hero-fight");
mkdirSync(out, { recursive: true });
const bytes = (path) => new Uint8Array(readFileSync(join(archive, path)));

/** A one-frame 64x64 clip that names `image` (a Bitmap-relative path). */
function clip(image) {
  const result = writeAnimation({
    magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 64, height: 64,
    frames: [{ image, transparent: { r: 255, g: 0, b: 255 }, sound: "" }], delay: 0.3, residue: new Uint8Array(),
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const candidate = { image: "battle/hero-candidate/fight-01.png", file: join(out, "fight-compact-64x64.png") };
const variants = {
  rest: { image: "battle/hero/rest-01.png", bitmap: bytes("Bitmap/battle/hero/rest-01.png") },
  old: { image: "battle/hero/fight-02.png", bitmap: bytes("Bitmap/battle/hero/fight-02.png") },
  candidate: { image: candidate.image, bitmap: new Uint8Array(readFileSync(candidate.file)) },
};
function pngOf(image) {
  const file = variants[image]?.bitmap;
  const result = decodePng(file ?? new Uint8Array());
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

for (const [name, variant] of Object.entries(variants)) {
  const extraFiles = new Map();
  extraFiles.set(`Misc/hero_rest.anm`, clip("battle/hero/rest-01.png"));
  extraFiles.set("Misc/hero_fight.anm", name === "rest" ? clip("battle/hero/rest-01.png") : clip(variant.image));
  for (const entry of Object.values(variants)) {
    extraFiles.set(`Bitmap/${entry.image}`, entry.bitmap);
  }
  const rig = bootUiRig({
    enemies: ["slime"],
    extraFiles,
    party: [{ key: "hero", hp: 30, smp: 6, name: "Hero" }],
  });
  awaitMenu(rig);
  const restFrame = rig.frame();
  const slot = { x: 536, y: 24 };
  const expected = pngOf(name === "rest" ? "rest" : name);
  const match = (frame) => {
    let drawn = 0, opaque = 0;
    for (let row = 0; row < 64; row += 1) for (let column = 0; column < 64; column += 1) {
      const at = (row * 64 + column) * 4;
      if (expected.rgba[at + 3] !== 255) continue;
      opaque += 1;
      const screen = ((slot.y + row) * frame.w + slot.x + column) * 4;
      if (frame.rgba[screen] === expected.rgba[at] && frame.rgba[screen + 1] === expected.rgba[at + 1] && frame.rgba[screen + 2] === expected.rgba[at + 2]) drawn += 1;
    }
    return drawn / Math.max(1, opaque);
  };
  let frame = restFrame;
  if (name !== "rest") {
    rig.press("ENTER", 1);
    rig.press("ENTER", 1);
    for (let step = 0; step < 30; step += 1) {
      rig.tick(2);
      frame = rig.frame();
      if (match(frame) > 0.95) break;
    }
  }
  const score = match(frame);
  const crop = (frameImage, scale) => {
    const px = new Uint8Array(64 * 64 * 4);
    for (let row = 0; row < 64; row += 1) {
      const from = ((slot.y + row) * frameImage.w + slot.x) * 4;
      px.set(frameImage.rgba.subarray(from, from + 64 * 4), row * 64 * 4);
    }
    return { px, scale };
  };
  // Save the 1x crop as a PNG with the rig's encoder (uncompressed is fine for a 64x64 tile).
  const { encodePng } = await import("../../../../packages/core/test/battle-ui-rig.ts");
  const one = crop(frame, 1).px;
  writeFileSync(join(out, `screen-${name}-1x.png`), encodePng(64, 64, one));
  console.log(`${name}: rendered slot match ${(score * 100).toFixed(0)}%`);
  if (name !== "rest") if (!(score > 0.95)) throw new Error(`${name} never reached the slot`);
}
