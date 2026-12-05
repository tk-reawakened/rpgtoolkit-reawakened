/**
 * Build a runtime-shaped people-and-creatures family tree OUTSIDE media/basic-demo.
 *
 * Usage: node build-family-pack.mjs [root]
 *
 * Produces the family layout the game and editor load: world frames, four-direction walk/idle clips, three-held-frame
 * battle clips, packed atlases with pixel-art-studio maps, and starter .tem/.ene files written with the repository's
 * own writers. Existing family stats are read from the archive and reused; the archive is never written.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import {
  assetKey, BinaryReader, IR_VERSION, createEmptyCharacter, readAnimation, readCharacter, readEnemy,
  writeAnimation, writeCharacter, writeEnemy,
} from "../../../../packages/core/src/index.ts";

const archive = resolve("media/basic-demo");
const root = resolve(process.argv[2] ?? "/tmp/tkr-people-creatures-pack");
if (root === archive || root.startsWith(archive + "/")) throw new Error("refusing to write into media/basic-demo");
const proof = join(archive, "workbench/people-creatures/proof");
const DIRS = ["south", "west", "east", "north"];
const STANCES = ["rest", "fight", "defend", "special", "die"];
const roles = [
  { id: "villager", family: "townsperson-villager", kind: "person", facing: "west" },
  { id: "courier", family: "townsperson-courier", kind: "person", facing: "west" },
  { id: "beetle", family: "beetle", kind: "creature", facing: "east" },
  { id: "wolf", family: "wolf", kind: "creature", facing: "east" },
  { id: "wisp", family: "wisp", kind: "creature", facing: "east" },
  { id: "golem", family: "golem", kind: "creature", facing: "east" },
];
const records = [];
const put = (source, destination) => {
  const target = join(root, destination); mkdirSync(dirname(target), { recursive: true }); copyFileSync(source, target);
  records.push({ source: source.slice(archive.length + 1), destination });
};
const write = (destination, bytes) => {
  const target = join(root, destination); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes);
  records.push({ destination, bytes: bytes.length });
};
const CRCTABLE = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRCTABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const t = new TextEncoder().encode(type); const body = new Uint8Array(t.length + data.length); body.set(t); body.set(data, t.length); const out = new Uint8Array(12 + data.length); const view = new DataView(out.buffer); view.setUint32(0, data.length); out.set(body, 4); view.setUint32(8 + data.length, crc32(body)); return out; };
function png(width, height, rgba) {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y += 1) { raw[y * (1 + width * 4)] = 0; raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1); }
  const ihdr = new DataView(new ArrayBuffer(13)); ihdr.setUint32(0, width); ihdr.setUint32(4, height); ihdr.setUint8(8, 8); ihdr.setUint8(9, 6);
  const parts = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", new Uint8Array(ihdr.buffer)), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())];
  const total = parts.reduce((n, p) => n + p.length, 0); const out = new Uint8Array(total); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
}
function decodePng(bytes) {
  // Frames are RGBA PNGs written by Pillow; decode with zlib for the non-interlaced 8-bit RGBA subset used here.
  let at = 8; let width = 0, height = 0; const idat = [];
  while (at < bytes.length) {
    const length = (bytes[at] << 24 | bytes[at+1] << 16 | bytes[at+2] << 8 | bytes[at+3]) >>> 0;
    const type = String.fromCharCode(...bytes.subarray(at+4, at+8));
    const data = bytes.subarray(at+8, at+8+length);
    if (type === "IHDR") { width = data[0]<<24|data[1]<<16|data[2]<<8|data[3]; height = data[4]<<24|data[5]<<16|data[6]<<8|data[7]; }
    if (type === "IDAT") idat.push(data);
    at += 12 + length;
  }
  const raw = deflateSync ? null : null;
  return { width, height, idat };
}
import { inflateSync } from "node:zlib";
function readPixels(path) {
  const bytes = readFileSync(path); const { width, height, idat } = decodePng(bytes);
  const raw = inflateSync(Buffer.concat(idat.map((d) => Buffer.from(d)))); const stride = 1 + width * 4; const out = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(width * 4);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * stride]; const line = raw.subarray(y * stride + 1, (y + 1) * stride);
    const row = new Uint8Array(width * 4);
    for (let x = 0; x < width * 4; x += 1) {
      const a = x >= 4 ? row[x - 4] : 0, b = previous[x], c = x >= 4 ? previous[x - 4] : 0;
      let value = line[x];
      if (filter === 1) value += a; else if (filter === 2) value += b; else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[x] = value & 255;
    }
    out.set(row, y * width * 4); previous = row;
  }
  return { width, height, rgba: out };
}
function paste(canvas, cw, image, x, y) {
  process.stdout.write("");
  for (let row = 0; row < image.height; row += 1) canvas.set(image.rgba.subarray(row * image.width * 4, (row + 1) * image.width * 4), ((y + row) * cw + x) * 4);
}
for (const role of roles) {
  const worldFolder = role.kind === "person" ? "characters" : "creatures";
  const source = join(proof, `candidate-${role.id}`);
  const fixedArchive = ["townsperson-villager", "townsperson-courier"].includes(role.family);
  const fixedWorld = join(archive, "Bitmap/characters", role.family);
  const worldAtlas = new Uint8Array(128 * 256 * 4);
  const walkClips = new Map();
  for (const [row, dir] of DIRS.entries()) {
    const anmPath = fixedArchive ? join(archive, `Misc/characters/${role.family}/walk-${dir}.anm`) : join(source, `candidate-walk-${dir}.anm`);
    const sourceAnm = readAnimation(new BinaryReader(readFileSync(anmPath), `${role.id}-walk-${dir}`));
    if (!sourceAnm.ok) throw new Error(sourceAnm.error.message);
    walkClips.set(dir, sourceAnm.value);
    for (const [col, image] of sourceAnm.value.frames.entries()) {
      const imagePath = fixedArchive ? join(archive, "Bitmap", image.image) : join(source, image.image);
      put(imagePath, `Bitmap/${worldFolder}/${role.family}/${dir}-0${col + 1}.png`);
      paste(worldAtlas, 128, readPixels(imagePath), col * 32, row * 64);
    }
  }
  write(`Bitmap/${worldFolder}/${role.family}/atlas.png`, png(128, 256, worldAtlas));
  const worldMap = { format: "pixel-art-studio-packed-v1", image: `../../../Bitmap/${worldFolder}/${role.family}/atlas.png`, tile_size: 32, size: [128, 256], frames: {} };
  for (const [row, dir] of DIRS.entries()) for (let col = 0; col < 4; col += 1) {
    worldMap.frames[`${dir}-0${col + 1}`] = { rect: [col * 32, row * 64, 32, 64], pivot: [16, 64], facing: dir, image: `${worldFolder}/${role.family}/${dir}-0${col + 1}.png` };
  }
  write(`workbench/people-creatures/atlases/${role.family}-world.json`, new TextEncoder().encode(JSON.stringify(worldMap, null, 2) + "\n"));
  for (const dir of DIRS) {
    const walkSource = walkClips.get(dir);
    const walk = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 32, height: 64,
      frames: walkSource.frames.map((_, index) => ({ image: `${worldFolder}/${role.family}/${dir}-0${index + 1}.png`, transparent: { r: 255, g: 0, b: 255 }, sound: "" })), delay: walkSource.delay, residue: new Uint8Array() });
    if (!walk.ok) throw new Error(walk.error.message);
    write(`Misc/${worldFolder}/${role.family}/walk-${dir}.anm`, walk.value);
    let idleFrames;
    let idleDelay;
    const sourceIdlePath = fixedArchive ? join(archive, `Misc/characters/${role.family}/idle-${dir}.anm`) : join(source, `candidate-idle-${dir}.anm`);
    if (existsSync(sourceIdlePath)) {
      const sourceIdle = readAnimation(new BinaryReader(readFileSync(sourceIdlePath), `${role.id}-idle-${dir}`));
      if (!sourceIdle.ok) throw new Error(sourceIdle.error.message);
      idleFrames = sourceIdle.value.frames.map((frame, index) => {
        const out = `${worldFolder}/${role.family}/idle-${dir}-0${index + 1}.png`;
        put(fixedArchive ? join(archive, "Bitmap", frame.image) : join(source, frame.image), `Bitmap/${out}`); return out;
      });
      idleDelay = sourceIdle.value.delay;
    } else {
      const candidate = role.id === "wisp" ? `wisp-hover-${dir}-a-32x64.png` : dir === "south" ? `${role.id}-front-32x64.png` : `${role.id}-${dir}-32x64.png`;
      const stand = existsSync(join(source, candidate)) ? candidate : `${role.id}-walk-${dir}-a-32x64.png`;
      const out = `${worldFolder}/${role.family}/idle-${dir}-01.png`;
      put(join(source, stand), `Bitmap/${out}`); idleFrames = [out]; idleDelay = 0.15;
    }
    const idle = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 32, height: 64,
      frames: idleFrames.map((image) => ({ image, transparent: { r: 255, g: 0, b: 255 }, sound: "" })), delay: idleDelay, residue: new Uint8Array() });
    if (!idle.ok) throw new Error(idle.error.message);
    write(`Misc/${worldFolder}/${role.family}/idle-${dir}.anm`, idle.value);
  }
  const battleAtlas = new Uint8Array(192 * 320 * 4);
  for (const [row, stance] of STANCES.entries()) {
    const sourcePng = join(source, `${role.id}-battle-${stance}-64x64.png`);
    const image = readPixels(sourcePng);
    for (let col = 0; col < 3; col += 1) {
      put(sourcePng, `Bitmap/battle/${role.family}/${stance}-0${col + 1}.png`);
      paste(battleAtlas, 192, image, col * 64, row * 64);
    }
    const held = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 64, height: 64,
      frames: [1,2,3].map((n) => ({ image: `battle/${role.family}/${stance}-0${n}.png`, transparent: { r: 255, g: 0, b: 255 }, sound: "" })), delay: readAnimation(new BinaryReader(readFileSync(join(source, `candidate-battle-${stance}.anm`)), stance)).value.delay, residue: new Uint8Array() });
    if (!held.ok) throw new Error(held.error.message);
    write(`Misc/battle/${role.family}/${stance}.anm`, held.value);
  }
  write(`Bitmap/battle/${role.family}/atlas.png`, png(192, 320, battleAtlas));
  const battleMap = { format: "pixel-art-studio-packed-v1", image: `../../../Bitmap/battle/${role.family}/atlas.png`, tile_size: 64, size: [192, 320], frames: {} };
  for (const [row, stance] of STANCES.entries()) for (let col = 0; col < 3; col += 1) {
    battleMap.frames[`${stance}-0${col + 1}`] = { rect: [col * 64, row * 64, 64, 64], pivot: [32, 64], stance, facing: role.facing, image: `battle/${role.family}/${stance}-0${col + 1}.png` };
  }
  write(`workbench/people-creatures/atlases/${role.family}-battle.json`, new TextEncoder().encode(JSON.stringify(battleMap, null, 2) + "\n"));
  if (role.kind === "person") {
    const template = readCharacter(new BinaryReader(readFileSync(join(archive, `Chrs/people/${role.family}.tem`)), role.family));
    const stats = template.ok ? template.value.stats : createEmptyCharacter().stats;
    const model = { ...createEmptyCharacter(), minor: 8, speed: template.ok ? template.value.speed : 0.05, name: role.family.replace(/^townsperson-/, "").replace(/^\w/, (c) => c.toUpperCase()), stats,
      movementAnimations: ["south","north","east","west"].map((d) => `characters/${role.family}/walk-${d}.anm`).concat(["","","",""]),
      idleAnimations: ["south","north","east","west"].map((d) => `characters/${role.family}/idle-${d}.anm`).concat(["","","",""]),
      idleTime: 3,
      battleStances: ["fight","defend","special","die","rest"].map((s) => `battle/${role.family}/${s}.anm`).concat("") };
    const bytes = writeCharacter(model); if (!bytes.ok) throw new Error(bytes.error.message);
    write(`Chrs/people/${role.family}.tem`, bytes.value);
  } else {
    const template = readEnemy(new BinaryReader(readFileSync(join(archive, `Enemy/creatures/${role.family}.ene`)), role.family));
    const stats = template.ok ? { hp: template.value.hp, smp: template.value.smp, fp: template.value.fp, dp: template.value.dp } : { hp: 20, smp: 0, fp: 4, dp: 2 };
    const model = { magic: "RPGTLKIT ENEMY", major: 2, minor: 1, name: role.family.replace(/^\w/, (c) => c.toUpperCase()),
      ...stats, canRun: 1, criticalOn: 0, criticalBy: 0, specialMoves: [], weaknesses: [], strengths: [], aiLevel: 0, customAi: 0,
      aiProgram: "", experienceReward: 0, goldReward: 0, defeatProgram: "", runAwayProgram: "",
      stances: STANCES.map((s) => `battle/${role.family}/${s}.anm`).concat(""), customStances: [], residue: new Uint8Array() };
    const bytes = writeEnemy(model); if (!bytes.ok) throw new Error(bytes.error.message);
    write(`Enemy/creatures/${role.family}.ene`, bytes.value);
  }
}
write("integration-manifest.json", new TextEncoder().encode(JSON.stringify({ schema: "tkr.people-creatures.pack", root, roles: roles.map((r) => r.family), records, notes: [
  "Battle clips hold three identical frames because each reviewed battle pose is a single static cel; they are not claimed as animation.",
  "Existing family stats are reused from the archive; original Hero/Mum and other family files are untouched.",
  "Licence source for these generated-image assets must be added to the family manifest before release; no CC0 claim beyond the project's rights is made here.",
] }, null, 2) + "\n"));
console.log(JSON.stringify({ root, files: records.length, roles: roles.length }, null, 2));
