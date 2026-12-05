/** Real engine playback of the eight released effects over light and dark backgrounds. */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { BinaryReader, createEmptyBoard, createEmptyCharacter, createEmptyMainFile, decodeTexture, readAnimation, writeBoard, writeCharacter, writeMainFile } from "@tk-reawakened/core";
import { encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../../../..");
const read = (p) => new Uint8Array(readFileSync(p));
const unwrap = (r) => { if (!r.ok) throw new Error(r.error?.message ?? "failed"); return r.value ?? r; };
const EFFECTS = ["poison-recovery", "rune-seal", "sunburst-heal", "stun-stars", "focus-sparks", "bubble-burst", "blossom-bloom", "arcane-ward"];
const files = new Map();
const frameFiles = new Map();
const release = join(root, "content/library/combat-effects/files");
for (const effect of EFFECTS) {
  const dir = join(release, "Bitmap/library/effects", effect);
  const names = readdirSync(dir).filter((name) => name.endsWith(".png")).sort();
  if (names.length !== 6) throw new Error(`${effect}: ${names.length} frames`);
  const bytes = read(join(release, "Misc/library/effects", `${effect}.anm`));
  const decoded = readAnimation(new BinaryReader(bytes, `${effect}.anm`));
  if (!decoded.ok) throw new Error(`${effect}: released clip does not decode: ${decoded.error?.message}`);
  if (decoded.value.frames.length !== 6) throw new Error(`${effect}: released clip has ${decoded.value.frames.length} frames`);
  if (Math.abs(decoded.value.delay - 0.08) > 1e-9) throw new Error(`${effect}: released clip delay ${decoded.value.delay}`);
  const expected = names.map((name) => `library/effects/${effect}/${name}`);
  if (decoded.value.frames.map((frame) => frame.image).join("|") !== expected.join("|")) throw new Error(`${effect}: clip frame references differ`);
  files.set(`Misc/library/effects/${effect}.anm`, bytes);
  for (const name of names) files.set(`Bitmap/library/effects/${effect}/${name}`, read(join(dir, name)));
  frameFiles.set(effect, names.map((name) => unwrap(decodeTexture(read(join(dir, name))))));
}
const COLUMNS = 4, ROWS = 2, CELL = 48, GAP = 28, LEFT = 24;
const placements = EFFECTS.flatMap((effect, index) => {
  const column = index % COLUMNS;
  const row = index < COLUMNS ? 0 : 1;
  return [
    { effect, x: LEFT + column * (CELL + GAP), y: 16 + row * 88, light: true },
    { effect, x: LEFT + column * (CELL + GAP), y: 248 + row * 88, light: false },
  ];
});
const ACTIONS = { "rune-seal": "ATTACK", "sunburst-heal": "HEAL", "arcane-ward": "SUPPORT" };
const program = [
  "colorrgb(216, 208, 190)", "fillrect(0, 0, 640, 232)",
  `colorrgb(20, 20, 20)`, `pixeltext(16, 2, "ACTION FEEDBACK: ATTACK / HEAL / SUPPORT")`,
  "colorrgb(26, 26, 38)", "fillrect(0, 232, 640, 480)",
  ...Object.keys(ACTIONS).flatMap((effect) => {
    const p = placements.find((entry) => entry.effect === effect && entry.light);
    return p === undefined ? [] : [
      `setimage("library/actors/hero.png", ${Math.max(0, p.x - 44)}, ${p.y + 8}, 32, 32)`,
      `pixeltext(${Math.max(0, p.x - 22)}, ${p.y - 12}, "${ACTIONS[effect]}")`,
    ];
  }),
  ...placements.map(({ effect, x, y }) => `pinnedanimation("library/effects/${effect}.anm", ${x}, ${y}, true)`),
  "wait()", "end()",
].join("\n");
files.set("Bitmap/library/actors/hero.png", read(join(root, "media/basic-demo/Bitmap/characters/hero/south-01.png")));
files.set("Prg/effects.prg", new TextEncoder().encode(program));
files.set("Boards/effects.brd", unwrap(writeBoard({ ...createEmptyBoard(), sizeX: 20, sizeY: 15, properties: { ...createEmptyBoard().properties, enterPrg: "effects.prg" } })));
files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") })));
files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "effects.brd", initChar: "hero.tem" })));
const bundled = new Map();
for (const name of readdirSync(join(root, "media/fonts"))) bundled.set(`media/fonts/${name}`, read(join(root, "media/fonts", name)));
const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const frameReadability = {};
for (const effect of EFFECTS) {
  const frames = frameFiles.get(effect);
  let minimumPixels = Infinity, minimumContrast = Infinity;
  for (const framesTexture of frames) {
    for (const bg of [[216, 208, 190], [26, 26, 38]]) {
      let pixels = 0, contrast = 0;
      const bgLum = luminance(...bg);
      for (let i = 0; i < framesTexture.rgba.length; i += 4) {
        if ((framesTexture.rgba[i + 3] ?? 0) === 0) continue;
        pixels += 1;
        contrast += Math.abs(luminance(framesTexture.rgba[i], framesTexture.rgba[i + 1], framesTexture.rgba[i + 2]) - bgLum);
      }
      minimumPixels = Math.min(minimumPixels, pixels);
      minimumContrast = Math.min(minimumContrast, pixels === 0 ? 0 : contrast / pixels);
    }
  }
  frameReadability[effect] = { minimumPixels, minimumContrast };
  console.log("frame", effect, minimumPixels, minimumContrast);
  if (minimumPixels < 8) throw new Error(`${effect}: a frame has only ${minimumPixels} visible pixels`);
  if (minimumContrast < 20) throw new Error(`${effect}: a frame averages only ${minimumContrast} luminance contrast`);
}
const plan = { schema: 1, seed: 7, width: 640, height: 480, maxTicks: 70, bundled: ["media/fonts"], batches: [1], keys: [], frames: [4, 12, 20, 28, 36].map((tick) => ({ label: `t${tick}`, tick })), games: [{ name: "effects", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
const run = runClosingFrames(plan, plan.games[0], files, bundled);
if (run.diagnostics.length) throw new Error(JSON.stringify(run.diagnostics.slice(0, 4)));
const frameAt = (tick) => run.frames.find((f) => f.label === `t${tick}`);
for (const tick of [20, 36]) {
  const frame = frameAt(tick);
  writeFileSync(join(here, `effects-t${tick}.png`), encodeRgbaPng({ w: frame.width, h: frame.height, rgba: frame.pixels }, (s) => new Uint8Array(deflateSync(s))));
}
const results = {};
for (const { effect, x, y, light } of placements) {
  const bg = light ? [216, 208, 190] : [26, 26, 38];
  const bgLum = luminance(...bg);
  let minimumChanged = Infinity, minimumContrast = Infinity, changed = false;
  let previous = null;
  for (const tick of [4, 12, 20, 28, 36]) {
    const frame = frameAt(tick);
    let diff = 0, contrast = 0;
    const sample = [];
    for (let py = 0; py < CELL; py += 1) for (let px = 0; px < CELL; px += 1) {
      const at = ((y + py) * frame.width + x + px) * 4;
      const rgb = [frame.pixels[at], frame.pixels[at + 1], frame.pixels[at + 2]];
      sample.push(...rgb);
      if (Math.abs(rgb[0] - bg[0]) + Math.abs(rgb[1] - bg[1]) + Math.abs(rgb[2] - bg[2]) > 12) {
        diff += 1;
        contrast += Math.abs(luminance(...rgb) - bgLum);
      }
    }
    minimumChanged = Math.min(minimumChanged, diff);
    minimumContrast = Math.min(minimumContrast, diff === 0 ? 0 : contrast / diff);
    if (previous && sample.some((value, index) => value !== previous[index])) changed = true;
    previous = sample;
  }
  const key = `${effect}:${light ? "light" : "dark"}`;
  results[key] = { background: light ? "light" : "dark", minimumChangedPixels: minimumChanged,
    minimumAverageContrast: minimumContrast, animates: changed, frameReadability: frameReadability[effect] };
  if (minimumChanged < 20) throw new Error(`${key} is nearly invisible in a sampled frame: ${minimumChanged}`);
  if (minimumContrast < 20) throw new Error(`${key} has weak average contrast: ${minimumContrast}`);
  if (!changed) throw new Error(`${key} did not animate`);
  for (const frames of frameFiles.get(effect)) {
    const w = 48, h = 48;
    for (let py = 0; py < h; py += 1) for (let px = 0; px < w; px += 1) {
      if (px !== 0 && py !== 0 && px !== w - 1 && py !== h - 1) continue;
      if ((frames.rgba[(py * w + px) * 4 + 3] ?? 0) !== 0) throw new Error(`${effect} touches its frame border at ${px},${py}`);
    }
  }
}
console.log(JSON.stringify({ diagnostics: run.diagnostics.length, frames: run.frames.length, results }, null, 2));
