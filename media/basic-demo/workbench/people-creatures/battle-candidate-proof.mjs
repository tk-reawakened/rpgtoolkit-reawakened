/**
 * Real combat playback proof for the candidate Darren/slime battle stances.
 * Boots the stock battle package on the engine VM, overrides the enemy battle ANMs/PNGs with the candidate cels,
 * opens a fight, and checks the candidate rest (and fight, if seen) pixels in the battle slot. Saves a screenshot.
 * Run from the repository root: node media/basic-demo/workbench/people-creatures/battle-candidate-proof.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { awaitMenu, bootUiRig } from "../../../../packages/core/test/battle-ui-rig.ts";
import { writeAnimation, assetKey, decodeTexture } from "../../../../packages/core/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..", "..");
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
const stances = { rest: "rest", fight: "fight", defend: "defend", special: "special", die: "die" };
const delays = { rest: 0.35, fight: 0.12, defend: 0.25, special: 0.2, die: 0.3 };

function battleOverrides(extraFiles, kind, dir, cels) {
  for (const [stance, file] of Object.entries(cels)) {
    const image = `battle/${dir}/candidate-${stance}-01.png`;
    const anim = writeAnimation({ magic: "RPGTLKIT ANIM", major: 2, minor: 3, width: 64, height: 64,
      frames: [{ image, transparent: { r: 255, g: 0, b: 255 }, sound: "" }], delay: delays[stance], residue: new Uint8Array() });
    if (!anim.ok) throw new Error(anim.error.message);
    extraFiles.set(`Misc/battle/${dir}/${stance}.anm`, anim.value);
    extraFiles.set(`Bitmap/${image}`, bytes(join(archive, "workbench/people-creatures/proof", kind, file)));
  }
}

function match(frame, x, y, cel) {
  let drawn = 0, opaque = 0;
  for (let row = 0; row < cel.h; row += 1) {
    for (let column = 0; column < cel.w; column += 1) {
      const at = (row * cel.w + column) * 4;
      if (cel.rgba[at + 3] !== 255) continue;
      opaque += 1;
      const screen = ((y + row) * frame.w + x + column) * 4;
      if (frame.rgba[screen] === cel.rgba[at] && frame.rgba[screen + 1] === cel.rgba[at + 1] && frame.rgba[screen + 2] === cel.rgba[at + 2]) drawn += 1;
    }
  }
  return opaque === 0 ? 0 : drawn / opaque;
}

const candidates = [
  { id: "slime", enemy: "creatures/slime", ene: "Enemy/creatures/slime.ene", dir: "slime", kind: "candidate-slime",
    cels: { rest: "slime-rest-64x64.png", fight: "slime-fight-64x64.png", defend: "slime-defend-64x64.png", special: "slime-special-release-64x64.png", die: "slime-die-64x64.png" } },
  { id: "darren", enemy: "people/darren", ene: "Enemy/people/darren.ene", dir: "darren-enemy", kind: "candidate-darren",
    cels: { rest: "darren-rest-64x64.png", fight: "darren-fight-64x64.png", defend: "darren-defend-64x64.png", special: "darren-special-64x64.png", die: "darren-die-64x64.png" } },
];

const results = [];
for (const candidate of candidates) {
  const extraFiles = new Map();
  extraFiles.set(candidate.ene, bytes(join(archive, candidate.ene)));
  battleOverrides(extraFiles, candidate.kind, candidate.dir, candidate.cels);
  const rig = bootUiRig({ enemies: [candidate.enemy], extraFiles, party: undefined });
  awaitMenu(rig);
  const restCel = decodeTexture(bytes(join(archive, "workbench/people-creatures/proof", candidate.kind, candidate.cels.rest)), "rest");
  const fightCel = decodeTexture(bytes(join(archive, "workbench/people-creatures/proof", candidate.kind, candidate.cels.fight)), "fight");
  if (!restCel.ok || !fightCel.ok) throw new Error("candidate cel did not decode");
  const slots = [[40, 40], [160, 40], [40, 152], [160, 152]];
  const bestRest = (frame) => {
    let best = { slot: null, score: 0 };
    for (const [x, y] of slots) { const score = match(frame, x, y, restCel.value); if (score > best.score) best = { slot: [x, y], score }; }
    return best;
  };
  const restFrame = rig.frame();
  writeFileSync(join(out, `${candidate.id}-rest.png`), png(restFrame.w, restFrame.h, restFrame.rgba));
  const rest = bestRest(restFrame);
  if (rest.score < 0.95) throw new Error(`${candidate.id} candidate rest did not reach a battle slot (best ${rest.score.toFixed(2)})`);
  rig.press("ENTER", 1);
  rig.press("ENTER", 1);
  let bestFight = { slot: null, score: 0, frame: 0 };
  let fightScreenshot = null;
  for (let step = 0; step < 300; step += 1) {
    rig.tick(1);
    const frame = rig.frame();
    for (const [x, y] of slots) {
      const score = match(frame, x, y, fightCel.value);
      if (score > bestFight.score) { bestFight = { slot: [x, y], score, frame: step }; fightScreenshot = { frame, step }; }
    }
    if (bestFight.score > 0.9) break;
  }
  if (bestFight.score <= 0.9) {
    // capture the final frame for inspection even if the fight stance did not appear in the bounded window
    fightScreenshot = { frame: rig.frame(), step: 300 };
  }
  if (fightScreenshot !== null) writeFileSync(join(out, `${candidate.id}-fight.png`), png(fightScreenshot.frame.w, fightScreenshot.frame.h, fightScreenshot.frame.rgba));
  results.push({ candidate: candidate.id, enemy: candidate.enemy, restFrame: `${candidate.id}-rest.png`, restMatch: { slot: rest.slot, score: Number(rest.score.toFixed(3)) },
    fightMatch: { slot: bestFight.slot, score: Number(bestFight.score.toFixed(3)), frame: bestFight.frame }, windowFrames: 300,
    diagnostics: rig.diagnostics.length });
}
writeFileSync(join(out, "combat-proof.json"), JSON.stringify({ note: "Stock battle booted with candidate enemy battle ANMs/PNGs; screenshots captured during a real fight.", results }, null, 2) + "\n");
console.log(JSON.stringify(results));
