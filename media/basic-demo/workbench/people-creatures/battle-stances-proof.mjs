/**
 * Real-engine stance proof for the repaired Hero/Pip battle art (#4575).
 *
 * For each stance, this authors a character whose five battle slots all name that committed stance, boots the
 * stock battle package through the repository VM, and captures the party slot from the 640x480 surface. It then
 * decodes the committed PNGs and proves which one the surface actually drew. It uses no workbench mock and no
 * hand-composed battle picture.
 *
 * Run from the repository root:
 *   node media/basic-demo/workbench/people-creatures/battle-stances-proof.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { awaitMenu, bootUiRig } from "../../../../packages/core/test/battle-ui-rig.ts";
import { BinaryReader, readCharacter, writeCharacter } from "../../../../packages/core/src/index.ts";
import { decodePng } from "../../../../packages/core/src/formats/image/png.ts";

function png(width, height, rgba) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) Buffer.from(rgba.subarray(y * width * 4, (y + 1) * width * 4)).copy(rows, y * (width * 4 + 1) + 1);
  const table = new Uint32Array(256).map((_, n) => { let c = n; for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1"); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "latin1"), data])), 0); return Buffer.concat([head, data, tail]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const out = join(here, "proof");
mkdirSync(out, { recursive: true });
const bytes = (path) => new Uint8Array(readFileSync(join(archive, path)));
const unwrap = (result) => { if (!result.ok) throw new Error(result.error.message); return result.value; };
const SLOT = { x: 536, y: 24, w: 64, h: 64 };
const STANCES = ["rest", "fight", "defend", "special", "die"];
const ACTORS = [{ id: "hero", name: "Hero" }, { id: "pip", name: "Pip" }];
const FRAMES = { rest: 2, fight: 3, defend: 2, special: 3, die: 3 };
const base = unwrap(readCharacter(new BinaryReader(bytes("Chrs/people/pip.tem"), "Chrs/people/pip.tem")));

function match(frame, cel) {
  let opaque = 0, drawn = 0;
  for (let row = 0; row < 64; row += 1) for (let column = 0; column < 64; column += 1) {
    const from = (row * 64 + column) * 4;
    if (cel.rgba[from + 3] !== 255) continue;
    opaque += 1;
    if (frame[from] === cel.rgba[from] && frame[from + 1] === cel.rgba[from + 1] && frame[from + 2] === cel.rgba[from + 2]) drawn += 1;
  }
  return opaque === 0 ? 0 : drawn / opaque;
}

function capture(actor, stance) {
  const extraFiles = new Map();
  for (const stanceFile of STANCES) {
    for (let index = 1; index <= FRAMES[stanceFile]; index += 1) extraFiles.set(`Bitmap/battle/${actor.id}/${stanceFile}-0${index}.png`, bytes(`Bitmap/battle/${actor.id}/${stanceFile}-0${index}.png`));
    extraFiles.set(`Misc/battle/${actor.id}/${stanceFile}.anm`, bytes(`Misc/battle/${actor.id}/${stanceFile}.anm`));
  }
  const character = { ...base, name: actor.name, movementAnimations: Array(8).fill(""), idleAnimations: Array(8).fill(""), battleStances: [...Array(5).fill(`battle/${actor.id}/${stance}.anm`), ""] };
  extraFiles.set("Chrs/hero.tem", unwrap(writeCharacter(character)));
  const rig = bootUiRig({ enemies: ["slime"], party: [{ key: "hero", hp: 42, smp: 12, name: actor.name }], extraFiles });
  awaitMenu(rig);
  const surface = rig.frame();
  const crop = new Uint8Array(64 * 64 * 4);
  for (let row = 0; row < 64; row += 1) for (let column = 0; column < 64; column += 1) {
    const from = ((SLOT.y + row) * surface.w + SLOT.x + column) * 4;
    crop.set(surface.rgba.subarray(from, from + 4), (row * 64 + column) * 4);
  }
  const observed = new Map();
  for (let step = 0; step < 240 && observed.size < FRAMES[stance]; step += 1) {
    const image = rig.frame();
    const crop = new Uint8Array(64 * 64 * 4);
    for (let row = 0; row < 64; row += 1) for (let column = 0; column < 64; column += 1) {
      const from = ((SLOT.y + row) * image.w + SLOT.x + column) * 4;
      crop.set(image.rgba.subarray(from, from + 4), (row * 64 + column) * 4);
    }
    for (let index = 1; index <= FRAMES[stance]; index += 1) {
      const path = `Bitmap/battle/${actor.id}/${stance}-0${index}.png`;
      const cel = unwrap(decodePng(bytes(path), path));
      if (match(crop, cel) >= 0.999 && !observed.has(index)) observed.set(index, { crop, frame: path });
    }
    if (observed.size < FRAMES[stance]) rig.tick(1);
  }
  if (observed.size !== FRAMES[stance]) throw new Error(`${actor.id} ${stance}: the surface showed ${observed.size} of ${FRAMES[stance]} frames`);
  if (rig.diagnostics.some((diagnostic) => diagnostic.code === "asset.missing")) throw new Error(`${actor.id} ${stance}: missing asset ${rig.diagnostics.find((d) => d.code === "asset.missing").message}`);
  const last = observed.get(FRAMES[stance]);
  return { crop: last.crop, frame: last.frame, score: 1, observed: [...observed.keys()] };
  if (rig.diagnostics.some((diagnostic) => diagnostic.code === "asset.missing")) throw new Error(`${actor.id} ${stance}: missing asset ${rig.diagnostics.find((d) => d.code === "asset.missing").message}`);
  return { crop, frame: candidates[0].path, score: Number(candidates[0].score.toFixed(3)) };
}

const rows = [];
const report = [];
for (const actor of ACTORS) {
  const row = new Uint8Array(5 * 64 * 64 * 4);
  for (const [column, stance] of STANCES.entries()) {
    const result = capture(actor, stance);
    for (let rowIndex = 0; rowIndex < 64; rowIndex += 1) row.set(result.crop.subarray(rowIndex * 256, (rowIndex + 1) * 256), (rowIndex * 5 + column) * 256);
    report.push({ actor: actor.id, stance, finalFrame: result.frame, observedFrames: result.observed, match: result.score, surface: "stock battle party slot, every frame observed through the engine surface" });
  }
  rows.push(row);
}
const strip = new Uint8Array(5 * 64 * 2 * 64 * 4);
for (let rowIndex = 0; rowIndex < 64; rowIndex += 1) {
  strip.set(rows[0].subarray(rowIndex * 5 * 256, (rowIndex + 1) * 5 * 256), (rowIndex * 5) * 256);
  strip.set(rows[1].subarray(rowIndex * 5 * 256, (rowIndex + 1) * 5 * 256), ((64 + rowIndex) * 5) * 256);
}
writeFileSync(join(out, "battle-stances-real.png"), png(5 * 64, 2 * 64, strip));
writeFileSync(join(out, "battle-stances-real.json"), JSON.stringify({ order: "rows: Hero, Pip; columns: rest, fight, defend, special, die", slots: report }, null, 2) + "\n");
console.log(JSON.stringify(report));
