/**
 * Combat playback proof for the candidate Darren/slime battle stances.
 * Boots the stock battle package on the engine VM and installs the ACTUAL committed candidate ANMs
 * (path-rebased to the pack, preserving frames/order/delay), then captures rest/fight/die gameplay frames.
 * Run from the repository root: node media/basic-demo/workbench/people-creatures/battle-candidate-proof.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { awaitMenu, bootUiRig } from "../../../../packages/core/test/battle-ui-rig.ts";
import { writeAnimation, assetKey, readAnimation, BinaryReader, decodeTexture } from "../../../../packages/core/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const archive = resolve(here, "..", "..");
const out = join(here, "proof", "combat");
mkdirSync(out, { recursive: true });

function png(width, height, rgba) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) Buffer.from(rgba.subarray(y * width * 4, (y + 1) * width * 4)).copy(rows, y * (width * 4 + 1) + 1);
  const table = new Uint32Array(256).map((_, n) => { let c = n; for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "latin1"), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const bytes = (path) => new Uint8Array(readFileSync(path));

const candidates = [
  { id: "slime", enemy: "creatures/slime", ene: "Enemy/creatures/slime.ene", dir: "slime", kind: "candidate-slime",
    cels: { rest: "slime-rest-64x64.png", fight: "slime-fight-64x64.png", defend: "slime-defend-64x64.png", special: "slime-special-release-64x64.png", die: "slime-die-64x64.png" } },
  { id: "darren", enemy: "people/darren", ene: "Enemy/people/darren.ene", dir: "darren-enemy", kind: "candidate-darren",
    cels: { rest: "darren-rest-64x64.png", fight: "darren-fight-64x64.png", defend: "darren-defend-64x64.png", special: "darren-special-64x64.png", die: "darren-die-64x64.png" } },
];

function installCommitted(extraFiles, candidate) {
  // Use the committed candidate ANMs, not newly-authored single-frame clips. Only the image paths are rebased
  // to the pack layout the stock battle loads; frames, order and delay are preserved.
  for (const stance of ["rest", "fight", "defend", "special", "die"]) {
    const anmPath = join(archive, "workbench/people-creatures/proof", candidate.kind, `candidate-${stance}.anm`);
    const read = readAnimation(new BinaryReader(bytes(anmPath), anmPath));
    if (!read.ok) throw new Error(`${candidate.id} ${stance}: ${JSON.stringify(read.error)}`);
    const original = read.value;
    const frames = original.frames.map((frame) => {
      const source = join(archive, "workbench/people-creatures/proof", candidate.kind, frame.image);
      const image = `battle/${candidate.dir}/candidate-${stance}-${basename(frame.image)}`;
      extraFiles.set(`Bitmap/${image}`, bytes(source));
      return { image, transparent: frame.transparent ?? { r: 255, g: 0, b: 255 }, sound: frame.sound ?? "" };
    });
    const written = writeAnimation({ magic: original.magic, major: original.major, minor: original.minor, width: original.width, height: original.height, frames, delay: original.delay, residue: original.residue });
    if (!written.ok) throw new Error(written.error.message);
    extraFiles.set(`Misc/battle/${candidate.dir}/${stance}.anm`, written.value);
  }
}

function match(frame, x, y, cel) {
  let drawn = 0, opaque = 0;
  for (let row = 0; row < cel.h; row += 1) for (let column = 0; column < cel.w; column += 1) {
    const at = (row * cel.w + column) * 4;
    if (cel.rgba[at + 3] !== 255) continue;
    opaque += 1;
    const screen = ((y + row) * frame.w + x + column) * 4;
    if (frame.rgba[screen] === cel.rgba[at] && frame.rgba[screen + 1] === cel.rgba[at + 1] && frame.rgba[screen + 2] === cel.rgba[at + 2]) drawn += 1;
  }
  return opaque === 0 ? 0 : drawn / opaque;
}

const results = [];
for (const candidate of candidates) {
  const extraFiles = new Map();
  extraFiles.set(candidate.ene, bytes(join(archive, candidate.ene)));
  installCommitted(extraFiles, candidate);
  const rig = bootUiRig({ enemies: [candidate.enemy], extraFiles });
  awaitMenu(rig);
  const slots = [[40, 40], [160, 40], [40, 152], [160, 152]];
  const best = (frame, kind, stance) => {
    const cel = decodeTexture(bytes(join(archive, "workbench/people-creatures/proof", candidate.kind, candidate.cels[stance])), stance);
    if (!cel.ok) throw new Error(cel.error.message);
    let bestMatch = { slot: null, score: 0 };
    for (const [x, y] of slots) { const score = match(frame, x, y, cel.value); if (score > bestMatch.score) bestMatch = { slot: [x, y], score }; }
    return bestMatch;
  };
  const restFrame = rig.frame();
  writeFileSync(join(out, `${candidate.id}-rest.png`), png(restFrame.w, restFrame.h, restFrame.rgba));
  const rest = best(restFrame, "rest", "rest");
  rig.press("ENTER", 1);
  rig.press("ENTER", 1);
  let bestFight = { slot: null, score: 0, frame: 0 };
  let bestDie = { slot: null, score: 0, frame: 0 };
  let bestSpecial = { slot: null, score: 0, frame: 0 };
  let sawDie = false;
  for (let step = 0; step < 3000; step += 1) {
    rig.tick(1);
    const frame = rig.frame();
    const fight = best(frame, "fight", "fight");
    if (fight.score > bestFight.score) { bestFight = { ...fight, frame: step }; writeFileSync(join(out, `${candidate.id}-fight.png`), png(frame.w, frame.h, frame.rgba)); }
    const special = best(frame, "special", "special");
    if (special.score > bestSpecial.score) { bestSpecial = { ...special, frame: step }; if (special.score > 0.9) writeFileSync(join(out, `${candidate.id}-special.png`), png(frame.w, frame.h, frame.rgba)); }
    const die = best(frame, "die", "die");
    if (die.score > bestDie.score) { bestDie = { ...die, frame: step }; writeFileSync(join(out, `${candidate.id}-die.png`), png(frame.w, frame.h, frame.rgba)); if (die.score > 0.9) sawDie = true; }
    if (rig.ui()?.["mode"] === "command" && step % 12 === 0) { rig.press("ENTER", 1); rig.press("ENTER", 1); }
    if (sawDie && bestSpecial.score > 0.9) break;
  }
  results.push({ candidate: candidate.id, enemy: candidate.enemy, restMatch: { slot: rest.slot, score: Number(rest.score.toFixed(3)) },
    fightMatch: { slot: bestFight.slot, score: Number(bestFight.score.toFixed(3)), frame: bestFight.frame },
    dieMatch: { slot: bestDie.slot, score: Number(bestDie.score.toFixed(3)), frame: bestDie.frame, observed: sawDie },
    specialMatch: { slot: bestSpecial.slot, score: Number(bestSpecial.score.toFixed(3)), frame: bestSpecial.frame },
    defend: "not exercised by this enemy-AI fight; separate menu/action proof required",
    anms: "committed candidate ANMs path-rebased; frames/order/delay preserved", diagnostics: rig.diagnostics.length });
}
writeFileSync(join(out, "combat-proof.json"), JSON.stringify({ note: "Stock battle booted with the committed candidate ANMs (path-rebased). Rest/fight/die gameplay frames are captured; defend/special are not exercised by this enemy-AI fight and are not claimed.", results }, null, 2) + "\n");
console.log(JSON.stringify(results));
