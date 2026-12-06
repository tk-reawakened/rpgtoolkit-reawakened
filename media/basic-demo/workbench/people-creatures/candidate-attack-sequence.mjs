/**
 * Continuous full-screen proof of the four-phase hero attack: rest -> wind-up -> contact (hit) -> recovery -> rest.
 * Records the phase on every tick, the enemy HP, and the mode; writes key frames, a per-tick JSON and frames for a GIF.
 *
 *   node media/basic-demo/workbench/people-creatures/candidate-attack-sequence.mjs
 */
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeAnimation } from "../../../../packages/core/src/index.ts";
import { awaitMenu, bootUiRig, encodePng } from "../../../../packages/core/test/battle-ui-rig.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const dir = join(here, "proof", "candidate-hero-attack4");
const framesDir = join(dir, "sequence-frames");
mkdirSync(dir, { recursive: true });
// A rerun must not keep a still from a previous clip.
rmSync(join(dir, "screen-windup.png"), { force: true });
rmSync(join(dir, "screen-contact.png"), { force: true });
rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });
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
const score = (frame, expected) => {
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
const phaseOf = (frame) => {
  if (score(frame, rest) > 0.95) return 0;
  for (let index = 0; index < 4; index += 1) if (score(frame, phases[index]) > 0.95) return index + 1;
  return -1;
};
const enemyHp = () => rig.state().actors.actors.filter((actor) => actor.kind === "enemy").map((actor) => actor.stats.hp);
const record = [];
const keyFrames = [];
let windupSaved = false;
let contactSaved = false;
const sampleFull = (frame, tick, phase) => {
  writeFileSync(join(framesDir, `tick-${String(tick).padStart(3, "0")}.png`), encodePng(frame.w, frame.h, frame.rgba));
  keyFrames.push({ tick, phase });
};
const saveFull = (frame, name) => writeFileSync(join(dir, `screen-${name}.png`), encodePng(frame.w, frame.h, frame.rgba));

const before = rig.frame();
const beforePhase = phaseOf(before);
if (beforePhase !== 0) throw new Error("the supplied rest frame is not on screen before the attack");
saveFull(before, "rest-before");
record.push({ tick: rig.state().time.tick, phase: 0, mode: "command", hp: enemyHp() });
rig.press("ENTER", 1);
rig.press("ENTER", 1);
for (let step = 0; step < 60; step += 1) {
  rig.tick(1);
  const frame = rig.frame();
  record.push({ tick: rig.state().time.tick, phase: phaseOf(frame), mode: rig.ui()?.["mode"] ?? "", hp: enemyHp() });
  if (step % 4 === 0) sampleFull(frame, step, record.at(-1).phase);
  if (record.at(-1).phase === 3 && !contactSaved) { saveFull(frame, "contact"); contactSaved = true; }
  if (record.at(-1).phase === 2 && !windupSaved) { saveFull(frame, "windup"); windupSaved = true; }
}
// Play to the command box and capture the return to rest.
for (let tick = 0; tick < 260 && rig.ui()?.["mode"] !== "command"; tick += 2) rig.tick(2);
const after = rig.frame();
if (phaseOf(after) !== 0) throw new Error("the rest frame did not return after the attack");
saveFull(after, "rest-after");
record.push({ tick: rig.state().time.tick, phase: 0, mode: "command", hp: enemyHp() });

writeFileSync(join(dir, "sequence.json"), JSON.stringify({ samples: record }, null, 2) + "\n");
console.log(record.map((entry) => `${entry.tick}:${entry.phase}:${entry.hp[0]}`).join(" "));
// Assertions: order, holds, hit timing, return to rest.
const firstSeen = [];
for (const entry of record) if (entry.phase >= 1 && firstSeen.at(-1) !== entry.phase && !firstSeen.includes(entry.phase)) firstSeen.push(entry.phase);
if (firstSeen.join(",") !== "1,2,3,4") throw new Error(`phases must first appear 1,2,3,4; saw ${firstSeen.join(",")}`);
const holds = [1, 2, 3, 4].map((phase) => record.filter((entry) => entry.phase === phase).length);
if (holds.some((count) => count < 6)) throw new Error(`every phase must hold at least 6 sampled ticks; holds ${holds.join(",")}`);
const hpDrop = record.find((entry) => entry.hp[0] < record[0].hp[0]);
if (hpDrop === undefined) throw new Error("the enemy took no damage");
// The stock battle applies the damage when the action starts, before the contact cel is drawn. Assert the drop is
// part of this attack (on a phase frame, after the attack began) rather than pretending it lands on contact.
if (hpDrop.phase < 1) throw new Error("the damage did not land during the attack sequence");
const firstPhaseTick = record.find((entry) => entry.phase >= 1)?.tick ?? -1;
if (hpDrop.tick < firstPhaseTick) throw new Error("the damage landed before the attack stance began");
const contactShownAfterDrop = record.some((entry) => entry.phase === 3 && entry.tick > hpDrop.tick);
if (!contactShownAfterDrop) throw new Error("the contact cel never follows the hit");
const last = record.at(-1);
if (last.phase !== 0) throw new Error("the sequence does not end on rest");
writeFileSync(join(dir, "sequence.json"), JSON.stringify({ holds, firstSeen, hpDropTick: hpDrop.tick, samples: record }, null, 2) + "\n");
console.log(`order ${firstSeen.join(",")}; holds ${holds.join(",")}; damage at tick ${hpDrop.tick} during the attack; contact followed; rest returned`);
