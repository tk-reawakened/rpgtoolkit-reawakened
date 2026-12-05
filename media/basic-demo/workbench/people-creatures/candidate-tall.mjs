/**
 * Stage the tall chunky candidate as the hero's fight pose on the real stock battle screen and capture the slot
 * before, during and after the attack, so the review sees the pose in the game at 1x.
 *
 *   node media/basic-demo/workbench/people-creatures/candidate-tall.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAnimation } from "../../../../packages/core/src/index.ts";
import { awaitMenu, bootUiRig, encodePng } from "../../../../packages/core/test/battle-ui-rig.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const dir = join(here, "proof", "candidate-hero-chunky2");
mkdirSync(dir, { recursive: true });
const read = (path) => new Uint8Array(readFileSync(path));
const decode = (data) => { const result = decodePng(data); if (!result.ok) throw new Error(result.error.message); return result.value; };

const image = "battle/hero-chunky2/fight-01.png";
const candidate = decode(read(join(dir, "fight.png")));
const restImage = decode(read(join(archive, "Bitmap", "battle", "hero", "rest-01.png")));
const clip = (frameImage, delay) => {
  const result = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 64, height: 64,
    frames: [{ image: frameImage, transparent: { r: 255, g: 0, b: 255 }, sound: "" }], delay, residue: new Uint8Array() });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const extraFiles = new Map();
extraFiles.set("Misc/hero_rest.anm", clip("battle/hero/rest-01.png", 0.35));
extraFiles.set("Misc/hero_fight.anm", clip(image, 0.3));
extraFiles.set("Bitmap/battle/hero/rest-01.png", read(join(archive, "Bitmap", "battle", "hero", "rest-01.png")));
extraFiles.set(`Bitmap/${image}`, read(join(dir, "fight.png")));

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
capture(rig.frame(), "rest-before");
if (!(match(rig.frame(), restImage) > 0.95)) throw new Error("the rest frame is not on screen before the attack");
rig.press("ENTER", 1);
rig.press("ENTER", 1);
let during = 0;
for (let step = 0; step < 30; step += 1) {
  rig.tick(1);
  during = match(rig.frame(), candidate);
  if (during > 0.95) break;
}
if (!(during > 0.95)) throw new Error(`the candidate never reached the slot (best ${(during * 100).toFixed(0)}%)`);
capture(rig.frame(), "candidate");
for (let tick = 0; tick < 260 && rig.ui()?.["mode"] !== "command"; tick += 4) rig.tick(4);
capture(rig.frame(), "rest-after");
if (!(match(rig.frame(), restImage) > 0.95)) throw new Error("the rest frame did not return after the attack");
console.log(`candidate matched ${(during * 100).toFixed(0)}% in the real slot; rest before and after matched`);
