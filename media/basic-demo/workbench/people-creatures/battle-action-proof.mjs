/**
 * Real action proof for the selected-cast battle cels (#4575).
 *
 * Fight and death are dispatched through the stock command menu with Pip's actual actor and the committed
 * fight/defend/special/die clips. Special uses the same selected Pip cels on a character with a learned Special,
 * because the Pip starter itself has no Special; the fixture's FIGHT and SPECIAL bindings are deliberately
 * different so a wrong stance cannot pass. Each captured party-slot frame is matched against the committed PNG;
 * repeats of the current phase are allowed, while a backward or skipped phase fails. Defend is not a stock command
 * and is covered only by the labelled rendering gallery.
 *
 * Run from the repository root after integrating the selected action cels:
 *   node media/basic-demo/workbench/people-creatures/battle-action-proof.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { assetKey, BinaryReader, readCharacter, writeCharacter } from "../../../../packages/core/src/index.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";
import { awaitMenu, bootUiRig, gameFiles, ui } from "../../../../packages/core/test/battle-ui-rig.ts";

function png(width, height, rgba) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) Buffer.from(rgba.subarray(y * width * 4, (y + 1) * width * 4)).copy(rows, y * (width * 4 + 1) + 1);
  const table = new Uint32Array(256).map((_, n) => { let c = n; for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1"); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "latin1"), data])), 0); return Buffer.concat([head, data, tail]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const root = "media/basic-demo";
const out = `${root}/workbench/people-creatures/proof`;
const bytes = (path) => new Uint8Array(readFileSync(`${root}/${path}`));
const unwrap = (result) => { if (!result.ok) throw new Error(result.error.message); return result.value; };
const SLOT = { x: 536, y: 24 };
const FRAMES = { fight: 3, special: 3, die: 3 };
const cels = {};
for (const stance of ["fight", "special", "die"]) cels[stance] = [1, 2, 3].map((i) => unwrap(decodePng(bytes(`Bitmap/battle/pip/${stance}-0${i}.png`), stance)));

function assets(extra) {
  for (const stance of ["rest", "fight", "defend", "special", "die"]) {
    const count = stance === "rest" || stance === "defend" ? 2 : 3;
    for (let i = 1; i <= count; i += 1) extra.set(`Bitmap/battle/pip/${stance}-0${i}.png`, bytes(`Bitmap/battle/pip/${stance}-0${i}.png`));
    extra.set(`Misc/battle/pip/${stance}.anm`, bytes(`Misc/battle/pip/${stance}.anm`));
  }
}
function crop(frame) {
  const result = new Uint8Array(64 * 64 * 4);
  for (let row = 0; row < 64; row += 1) for (let column = 0; column < 64; column += 1) {
    const from = ((SLOT.y + row) * frame.w + SLOT.x + column) * 4;
    result.set(frame.rgba.subarray(from, from + 4), (row * 64 + column) * 4);
  }
  return result;
}
function score(frame, cel) {
  let opaque = 0, same = 0;
  for (let i = 0; i < 64 * 64; i += 1) {
    if (cel.rgba[i * 4 + 3] !== 255) continue;
    opaque += 1;
    if (frame[i * 4] === cel.rgba[i * 4] && frame[i * 4 + 1] === cel.rgba[i * 4 + 1] && frame[i * 4 + 2] === cel.rgba[i * 4 + 2]) same += 1;
  }
  return opaque === 0 ? 0 : same / opaque;
}
function capture(rig, stance, limit) {
  const ordered = [];
  let current = -1;
  let armed = false;
  let armedAt = -1;
  // The engine starts the pinned stance animation a fixed three UI ticks after the actor's stance changes (asset
  // resolution + first redraw); Special's already-loaded clip is visible on the trigger tick. These are observed
  // engine render timings, asserted below, not a licence to skip post-transition frames.
  const renderLag = stance === "special" ? 0 : 3;
  for (let step = 0; step < limit && ordered.length < FRAMES[stance]; step += 1) {
    const cropFrame = crop(rig.frame());
    const scores = cels[stance].map((cel) => score(cropFrame, cel));
    let match = -1;
    for (let index = 0; index < scores.length; index += 1) {
      if (scores[index] >= 0.99 && (match < 0 || scores[index] > scores[match])) match = index;
    }
    if (!armed) {
      // Gate on the intended party actor's own stance transition (or the intended actor reaching zero HP for death),
      // not merely any act phase. Target selection and the enemy's earlier attack must not arm this capture.
      const dictionary = ui(rig);
      const actorId = rig.state().battle?.parties[1][0]?.actorId;
      const actor = rig.state().actors.actors.find((candidate) => candidate.id === actorId);
      const expected = stance === "special" ? "special move" : stance;
      const ready = stance === "die"
        ? actor !== undefined && actor.stats.hp <= 0
        : dictionary["acting"] === actorId && dictionary["actingstance"] === expected;
      if (!ready) {
        if (step + 1 < limit) rig.tick(1);
        continue;
      }
      armed = true;
      armedAt = step;
      if (renderLag === 0 && match !== 0) throw new Error(`${stance}: trigger tick did not show frame 1 at tick ${step}`);
    }
    if (armed && current < 0) {
      const elapsed = step - armedAt;
      if (elapsed < renderLag) {
        if (match >= 0) throw new Error(`${stance}: stance frame ${match + 1} appeared before the expected render tick`);
        if (step + 1 < limit) rig.tick(1);
        continue;
      }
      if (match !== 0) throw new Error(`${stance}: first observable stance frame was not frame 1 at tick ${step}`);
    }
    if (match >= 0) {
      if (current < 0) {
        if (match !== 0) throw new Error(`${stance}: frame ${match + 1} appeared before expected frame 1 at tick ${step}`);
        current = 0;
        ordered.push({ index: 1, tick: step, repeats: 0, crop: cropFrame, frame: `Bitmap/battle/pip/${stance}-01.png`, match: Number(scores[0].toFixed(4)) });
      } else if (match === current) {
        ordered.at(-1).repeats += 1;
      } else if (match === current + 1) {
        current = match;
        ordered.push({ index: match + 1, tick: step, repeats: 0, crop: cropFrame, frame: `Bitmap/battle/pip/${stance}-0${match + 1}.png`, match: Number(scores[match].toFixed(4)) });
      } else if (match > current + 1) {
        throw new Error(`${stance}: skipped from frame ${current + 1} to ${match + 1} at tick ${step}`);
      } else {
        throw new Error(`${stance}: went backward from frame ${current + 1} to ${match + 1} at tick ${step}`);
      }
    } else if (current >= 0) {
      throw new Error(`${stance}: no committed frame matched after playback began at tick ${step}`);
    }
    if (ordered.length < FRAMES[stance]) rig.tick(1);
  }
  if (ordered.length !== FRAMES[stance]) throw new Error(`${stance}: observed ${ordered.length}/${FRAMES[stance]} frames`);
  if (ordered.map((entry) => entry.index).join(",") !== "1,2,3") throw new Error(`${stance}: frames out of order: ${ordered.map((entry) => entry.index).join(",")}`);
  return ordered;
}
function charWith(stance, special) {
  if (!special) return bytes("Chrs/people/pip.tem");
  const basePath = "Chrs/mage.tem";
  const base = unwrap(readCharacter(new BinaryReader(gameFiles({}).files.get(assetKey(basePath)), basePath)));
  return unwrap(writeCharacter({ ...base, name: "Pip", movementAnimations: Array(8).fill(""), idleAnimations: Array(8).fill(""), battleStances: ["battle/pip/fight.anm", "battle/pip/defend.anm", "battle/pip/special.anm", "battle/pip/die.anm", "battle/pip/rest.anm", ""] }));
}
function rigFor(char, hp) {
  const extra = new Map(); assets(extra); extra.set("Chrs/hero.tem", char);
  return bootUiRig({ enemies: ["slime"], slimeHp: 400, party: [{ key: "hero", hp, smp: 20, name: "Pip" }], extraFiles: extra });
}
const result = {};
// Fight: real command dispatch.
{
  const rig = rigFor(charWith("fight", false), 42);
  awaitMenu(rig);
  rig.press("ENTER", 8); rig.press("ENTER", 0);
  result.fight = capture(rig, "fight", 180).map(({ crop, frame, match, tick, repeats }) => ({ crop, frame, match, tick, repeats }));
}
// Special: a learned Special on the selected Pip battle art, dispatched through the real list/target menu.
{
  const rig = rigFor(charWith("special", true), 42);
  awaitMenu(rig);
  rig.press("DOWN", 8); rig.press("ENTER", 8);
  if (ui(rig).listkind !== "special") throw new Error(`special list not opened: ${ui(rig).listkind}`);
  rig.press("ENTER", 8); rig.press("ENTER", 8); rig.press("ENTER", 0);
  result.special = capture(rig, "special", 220).map(({ crop, frame, match, tick, repeats }) => ({ crop, frame, match, tick, repeats }));
}
// Death: the enemy kills the one-hit-point party member; the real die clip is observed in order.
{
  const rig = rigFor(charWith("fight", false), 1);
  awaitMenu(rig);
  rig.press("ENTER", 8); rig.press("ENTER", 0);
  result.die = capture(rig, "die", 300).map(({ crop, frame, match, tick, repeats }) => ({ crop, frame, match, tick, repeats }));
}
const rows = ["fight", "special", "die"];
const strip = new Uint8Array(3 * 64 * 3 * 64 * 4);
for (const [row, stance] of rows.entries()) for (const [col, entry] of result[stance].entries()) {
  for (let y = 0; y < 64; y += 1) strip.set(entry.crop.subarray(y * 256, (y + 1) * 256), ((row * 64 + y) * 3 + col) * 256);
}
writeFileSync(`${out}/battle-action-real.png`, png(3 * 64, 3 * 64, strip));
const publicResult = Object.fromEntries(rows.map((stance) => [stance, result[stance].map(({ frame, match, tick, repeats }) => ({ frame, match, tick, repeats }))]));
writeFileSync(`${out}/battle-action-real.json`, JSON.stringify({ order: { rows: ["fight", "special", "die"], columns: "frame 1..3" }, result: publicResult, fixtures: { actor: "Pip battle art", fight: "Pip starter actor through the real Fight menu", special: "synthetic actor carrying a learned Special and selected Pip battle clips with distinct FIGHT/SPECIAL stance bindings; labelled fixture", die: "one-HP Pip starter actor killed by the slime; labelled fixture" }, capture: "64x64 party-slot pixels captured from the live engine surface each tick; strip is assembled from those captures", defend: "No stock command dispatches Defend; the rendering gallery is not action evidence." }, null, 2) + "\n");
console.log(JSON.stringify(publicResult));
