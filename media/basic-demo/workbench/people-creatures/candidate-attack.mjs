/**
 * Stage the four-phase hero attack on the real stock battle screen, prove the phases play in order, capture each
 * phase from the slot at 1x, and check the planted front foot keeps its column.
 *
 *   node media/basic-demo/workbench/people-creatures/candidate-attack.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAnimation } from "../../../../packages/core/src/index.ts";
import { awaitMenu, bootUiRig, encodePng } from "../../../../packages/core/test/battle-ui-rig.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const dir = join(here, "proof", "candidate-hero-attack3");
mkdirSync(dir, { recursive: true });
const read = (path) => new Uint8Array(readFileSync(path));
const decode = (data) => { const result = decodePng(data); if (!result.ok) throw new Error(result.error.message); return result.value; };

const images = [1, 2, 3, 4].map((n) => `battle/hero-attack/phase-${n}.png`);
const phases = images.map((_, index) => decode(read(join(dir, `phase-${index + 1}.png`))));
const rest = decode(read(join(archive, "Bitmap", "battle", "hero", "rest-01.png")));
const clip = (frames, delay) => {
  const result = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 64, height: 64,
    frames: frames.map((image) => ({ image, transparent: { r: 255, g: 0, b: 255 }, sound: "" })), delay, residue: new Uint8Array() });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const extraFiles = new Map();
extraFiles.set("Misc/hero_rest.anm", clip(["battle/hero/rest-01.png"], 0.35));
extraFiles.set("Misc/hero_fight.anm", clip(images, 0.2));
extraFiles.set("Bitmap/battle/hero/rest-01.png", read(join(archive, "Bitmap", "battle", "hero", "rest-01.png")));
images.forEach((image, index) => extraFiles.set(`Bitmap/${image}`, read(join(dir, `phase-${index + 1}.png`))));

const rig = bootUiRig({ enemies: ["slime"], extraFiles, party: [{ key: "hero", hp: 30, smp: 6, name: "Hero" }] });
awaitMenu(rig);
const slot = { x: 536, y: 24 };
const match = (frame, expected) => {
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
const capture = (frame, name) => {
  const px = new Uint8Array(64 * 64 * 4);
  for (let row = 0; row < 64; row += 1) {
    const from = ((slot.y + row) * frame.w + slot.x) * 4;
    px.set(frame.rgba.subarray(from, from + 64 * 4), row * 64 * 4);
  }
  writeFileSync(join(dir, `screen-${name}-1x.png`), encodePng(64, 64, px));
};
if (!(match(rig.frame(), rest) > 0.95)) throw new Error("the supplied rest frame is not on screen");
capture(rig.frame(), "rest");
rig.press("ENTER", 1);
rig.press("ENTER", 1);
const order = [];
const best = [0, 0, 0, 0];
for (let step = 0; step < 60; step += 1) {
  rig.tick(1);
  const frame = rig.frame();
  for (let index = 0; index < 4; index += 1) {
    const score = match(frame, phases[index]);
    best[index] = Math.max(best[index], score);
    if (score > 0.95 && order.at(-1) !== index + 1) {
      order.push(index + 1);
      capture(frame, `phase-${index + 1}`);
    }
  }
  if (order.length === 4) break;
}
console.log(`best matches ${best.map((value) => `${(value * 100).toFixed(0)}%`).join(", ")}; order seen ${order.join(",")}`);
if (!(best.every((value) => value > 0.95))) throw new Error("every phase must reach the slot");
if (order.join(",") !== "1,2,3,4" || order.length !== 4) throw new Error(`phases must first appear in order, saw ${order.join(",")}`);

// Planted front foot: measured on the staged frames themselves (the screen capture keeps an opaque background).
const footColumns = phases.map((image) => {
  const columns = [];
  for (let x = 0; x < 64; x += 1) {
    for (let y = 60; y < 63; y += 1) {
      if (image.rgba[(y * 64 + x) * 4 + 3] > 0) { columns.push(x); break; }
    }
  }
  return Math.min(...columns);
});
console.log(`planted front foot columns: ${footColumns.join(", ")}`);
if (new Set(footColumns).size !== 1) throw new Error(`the planted front foot moved: ${footColumns.join(", ")}`);
console.log("four phases played in order with a planted front foot");
