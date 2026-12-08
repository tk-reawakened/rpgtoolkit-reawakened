/**
 * Real action proof for the selected-cast battle cels (#4575, #4753).
 *
 * Every action is dispatched through the stock command menu with the shipped starter actors and their committed
 * fight/defend/special/die clips. Each of the four selected cast members now carries its own starter special move
 * (`SpcMove/*.spc`), so Special is proved from the real character animation with no synthetic fixture: the menu must
 * list the character's own move, the actor's SMP must fall and the target's HP must fall. Each captured party-slot
 * frame is matched against the committed PNG; repeats of the current phase are allowed, while a backward or skipped
 * phase fails. Defend is not a stock command and is covered only by the labelled rendering gallery.
 *
 * Run from the repository root after integrating the selected action cels:
 *   node media/basic-demo/workbench/people-creatures/battle-action-proof.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { BinaryReader, readCharacter, readSpecialMove } from "@tk-reawakened/core";
import { decodePng } from "./strict-png.mjs";
import { awaitMenu, bootUiRig, ui } from "rpgtoolkit-reawakened/battle-ui-rig";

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
const CAST = ["pip", "destiny", "townsperson-shopkeeper", "townsperson-courier"];
const cels = {};
function celsFor(id, stance) {
  const key = `${id}:${stance}`;
  cels[key] ??= [1, 2, 3].map((i) => unwrap(decodePng(bytes(`Bitmap/battle/${id}/${stance}-0${i}.png`), `${id} ${stance} ${i}`)));
  return cels[key];
}

function assets(extra, id) {
  for (const stance of ["rest", "fight", "defend", "special", "die"]) {
    const count = stance === "rest" || stance === "defend" ? 2 : 3;
    for (let i = 1; i <= count; i += 1) extra.set(`Bitmap/battle/${id}/${stance}-0${i}.png`, bytes(`Bitmap/battle/${id}/${stance}-0${i}.png`));
    extra.set(`Misc/battle/${id}/${stance}.anm`, bytes(`Misc/battle/${id}/${stance}.anm`));
  }
  const character = unwrap(readCharacter(new BinaryReader(bytes(`Chrs/people/${id}.tem`), `${id}.tem`)));
  const move = character.specialMoves.find((slot) => slot.file !== "");
  if (move === undefined) throw new Error(`${id} has no starter special move`);
  extra.set(`SpcMove/${move.file}`, bytes(`SpcMove/${move.file}`));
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
function capture(rig, stance, limit, id) {
  const stanceCels = celsFor(id, stance);
  const ordered = [];
  let current = -1;
  let armed = false;
  for (let step = 0; step < limit && ordered.length < FRAMES[stance]; step += 1) {
    const cropFrame = crop(rig.frame());
    const scores = stanceCels.map((cel) => score(cropFrame, cel));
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
      const triggered = stance === "die"
        ? actor !== undefined && actor.stats.hp <= 0
        : dictionary["acting"] === actorId && dictionary["actingstance"] === expected;
      const files = dictionary["files"];
      const expectedFile = actor === undefined ? "" : String(files?.[`${actor.source}|${expected}`] ?? "");
      const pinned = rig.state().fx.animations.some((animation) => animation.pinned === true
        && animation.loaded === true && animation.file === expectedFile);
      if (!triggered || expectedFile === "" || !pinned) {
        if (step + 1 < limit) rig.tick(1);
        continue;
      }
      armed = true;
      if (match !== 0) throw new Error(`${stance}: first drawable stance frame was not frame 1 at tick ${step}`);
    }
    if (match >= 0) {
      if (current < 0) {
        if (match !== 0) throw new Error(`${stance}: frame ${match + 1} appeared before expected frame 1 at tick ${step}`);
        current = 0;
        ordered.push({ index: 1, tick: step, repeats: 0, crop: cropFrame, frame: `Bitmap/battle/${id}/${stance}-01.png`, match: Number(scores[0].toFixed(4)) });
      } else if (match === current) {
        ordered.at(-1).repeats += 1;
      } else if (match === current + 1) {
        current = match;
        ordered.push({ index: match + 1, tick: step, repeats: 0, crop: cropFrame, frame: `Bitmap/battle/${id}/${stance}-0${match + 1}.png`, match: Number(scores[match].toFixed(4)) });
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
function rigFor(id, hp) {
  const extra = new Map();
  assets(extra, id);
  extra.set("Chrs/hero.tem", bytes(`Chrs/people/${id}.tem`));
  const character = unwrap(readCharacter(new BinaryReader(bytes(`Chrs/people/${id}.tem`), `${id}.tem`)));
  // The rig's "hero" slot fixes maxSmp at 12; start at that cap so the stored move cost is never clamped away,
  // which lets the proof assert the exact SMP the `.spc` charges.
  return bootUiRig({ enemies: ["slime"], slimeHp: 400, party: [{ key: "hero", hp, smp: 12, name: character.name }], extraFiles: extra });
}
const result = {};
// Fight: real command dispatch.
{
  const rig = rigFor("pip", 42);
  awaitMenu(rig);
  rig.press("ENTER", 8); rig.press("ENTER", 0);
  result.fight = capture(rig, "fight", 180, "pip").map(({ crop, frame, match, tick, repeats }) => ({ crop, frame, match, tick, repeats }));
}
// Special: each selected cast member's own starter move through the real list/target menu.
const specials = {};
const specialChecks = {};
for (const id of CAST) {
  const rig = rigFor(id, 42);
  awaitMenu(rig);
  const actorId = rig.state().battle?.parties[1][0]?.actorId;
  const actorOf = () => rig.state().actors.actors.find((candidate) => candidate.id === actorId);
  const enemy = () => rig.state().actors.actors.find((candidate) => candidate.kind === "enemy");
  const character = unwrap(readCharacter(new BinaryReader(bytes(`Chrs/people/${id}.tem`), `${id}.tem`)));
  const slot = character.specialMoves.find((candidate) => candidate.file !== "");
  if (slot === undefined) throw new Error(`${id}: no starter special move is bound`);
  const move = unwrap(readSpecialMove(new BinaryReader(bytes(`SpcMove/${slot.file}`), slot.file)));
  const smpBefore = actorOf()?.stats.smp, enemyHpBefore = enemy()?.stats.hp;
  rig.press("DOWN", 8); rig.press("ENTER", 8);
  if (ui(rig).listkind !== "special") throw new Error(`${id}: special list not opened: ${ui(rig).listkind}`);
  // Select the target list, then start sampling before the target-confirm key is delivered. The 8-tick helper
  // would consume the first part of the 12-tick special frame.
  rig.press("ENTER", 8); rig.press("ENTER", 0);
  specials[id] = capture(rig, "special", 220, id).map(({ crop, frame, match, tick, repeats }) => ({ crop, frame, match, tick, repeats }));
  const smpAfter = actorOf()?.stats.smp, enemyHpAfter = enemy()?.stats.hp;
  if (smpBefore - smpAfter !== move.smpCost) throw new Error(`${id}: SMP spent ${smpBefore - smpAfter}, expected the stored cost ${move.smpCost}`);
  if (enemyHpBefore - enemyHpAfter !== move.damage) throw new Error(`${id}: target lost ${enemyHpBefore - enemyHpAfter} HP, expected the stored damage ${move.damage}`);
  // The stock battle labels a list entry with its file stem (docs/spec/engine/battle.md#bat-11), so the message
  // naming that stem proves this character's own move file was the one chosen, not another slot.
  const message = String(ui(rig).message ?? "");
  const label = slot.file.replace(/\.spc$/, "");
  if (!message.includes(label)) throw new Error(`${id}: the action message did not name ${JSON.stringify(label)}: ${message}`);
  specialChecks[id] = { move: move.name, cost: move.smpCost, damage: move.damage, smpBefore, smpAfter, enemyHpBefore, enemyHpAfter, list: "special" };
}
result.specials = specials;
// The three-row Pip strip keeps its original shape; Pip's own row is the first entry.
result.special = specials.pip;
// Death: the enemy kills the one-hit-point party member; the real die clip is observed in order.
{
  const rig = rigFor("pip", 1);
  awaitMenu(rig);
  rig.press("ENTER", 8); rig.press("ENTER", 0);
  result.die = capture(rig, "die", 300, "pip").map(({ crop, frame, match, tick, repeats }) => ({ crop, frame, match, tick, repeats }));
}
const rows = ["fight", "special", "die"];
const strip = new Uint8Array(3 * 64 * 3 * 64 * 4);
for (const [row, stance] of rows.entries()) for (const [col, entry] of result[stance].entries()) {
  for (let y = 0; y < 64; y += 1) strip.set(entry.crop.subarray(y * 256, (y + 1) * 256), ((row * 64 + y) * 3 + col) * 256);
}
writeFileSync(`${out}/battle-action-real.png`, png(3 * 64, 3 * 64, strip));
const castStrip = new Uint8Array(CAST.length * 64 * 3 * 64 * 4);
for (const [row, id] of CAST.entries()) for (const [col, entry] of result.specials[id].entries()) {
  for (let y = 0; y < 64; y += 1) castStrip.set(entry.crop.subarray(y * 256, (y + 1) * 256), ((row * 64 + y) * 3 + col) * 256);
}
writeFileSync(`${out}/battle-special-cast.png`, png(3 * 64, CAST.length * 64, castStrip));
const publicResult = Object.fromEntries(rows.map((stance) => [stance, result[stance].map(({ frame, match, tick, repeats }) => ({ frame, match, tick, repeats }))]));
const publicSpecials = Object.fromEntries(CAST.map((id) => [id, result.specials[id].map(({ frame, match, tick, repeats }) => ({ frame, match, tick, repeats }))]));
writeFileSync(`${out}/battle-action-real.json`, JSON.stringify({
  order: { rows: ["fight", "special", "die"], columns: "frame 1..3" },
  result: publicResult,
  specials: { order: { rows: CAST, columns: "frame 1..3" }, result: publicSpecials, checks: specialChecks },
  fixtures: { actor: "Pip battle art", fight: "the shipped Pip starter actor through the real Fight menu", special: "each shipped selected-cast starter (.tem and .spc) through the real Special list and target menu; no synthetic actor", die: "one-HP Pip starter actor killed by the slime" },
  capture: "64x64 party-slot pixels captured from the live engine surface each tick; strips are assembled from those captures",
  defend: "No stock command dispatches Defend; the rendering gallery is not action evidence.",
}, null, 2) + "\n");
console.log(JSON.stringify({ fight: publicResult.fight, special: publicResult.special, die: publicResult.die, specials: publicSpecials }));
