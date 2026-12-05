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
const programFor = (enabled) => [
  "colorrgb(216, 208, 190)", "fillrect(0, 0, 640, 232)",
  `colorrgb(20, 20, 20)`, `pixeltext(16, 2, "EFFECTS: LIGHT AND DARK")`,
  "colorrgb(26, 26, 38)", "fillrect(0, 232, 640, 480)",
  ...(enabled ? placements.map(({ effect, x, y }) => `pinnedanimation("library/effects/${effect}.anm", ${x}, ${y}, true)`) : []),
  "wait()", "end()",
].join("\n");
files.set("Bitmap/library/actors/hero.png", read(join(root, "media/basic-demo/Bitmap/characters/hero/south-01.png")));
files.set("Prg/effects.prg", new TextEncoder().encode(programFor(true)));
files.set("Boards/effects.brd", unwrap(writeBoard({ ...createEmptyBoard(), sizeX: 20, sizeY: 15, properties: { ...createEmptyBoard().properties, enterPrg: "effects.prg" } })));
files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") })));
files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "effects.brd", initChar: "hero.tem" })));
const bundled = new Map();
for (const name of readdirSync(join(root, "media/fonts"))) bundled.set(`media/fonts/${name}`, read(join(root, "media/fonts", name)));
const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const frameReadability = {};
for (const effect of EFFECTS) {
  const frames = frameFiles.get(effect);
  const counts = frames.map((texture) => {
    let count = 0;
    for (let i = 3; i < texture.rgba.length; i += 4) if ((texture.rgba[i] ?? 0) !== 0) count += 1;
    return count;
  });
  const peakIndex = counts.indexOf(Math.max(...counts));
  const peak = counts[peakIndex];
  if (peak < 20) throw new Error(`${effect}: peak frame has only ${peak} visible pixels`);
  if (counts[0] > peak * 0.6 || counts.at(-1) > peak * 0.6) throw new Error(`${effect}: tails are not sparse: ${counts}`);
  if (counts.at(-1) > counts.at(-2)) throw new Error(`${effect}: final frame rebounds instead of fading: ${counts}`);
  for (let index = peakIndex + 1; index < counts.length; index += 1) {
    if (counts[index] > counts[index - 1]) throw new Error(`${effect}: frame ${index + 1} rebounds after the peak: ${counts}`);
  }
  let minimumContrast = Infinity;
  for (const texture of frames) {
    let pixels = 0, contrast = 0;
    for (const bg of [[216, 208, 190], [26, 26, 38]]) {
      const bgLum = luminance(...bg);
      for (let i = 0; i < texture.rgba.length; i += 4) {
        if ((texture.rgba[i + 3] ?? 0) === 0) continue;
        pixels += 1;
        contrast += Math.abs(luminance(texture.rgba[i], texture.rgba[i + 1], texture.rgba[i + 2]) - bgLum);
      }
    }
    if (pixels > 0) minimumContrast = Math.min(minimumContrast, contrast / pixels);
  }
  frameReadability[effect] = { counts, peak, minimumContrast };
  if (minimumContrast < 20) throw new Error(`${effect}: a visible frame averages only ${minimumContrast} luminance contrast`);
}
const plan = { schema: 1, seed: 7, width: 640, height: 480, maxTicks: 70, bundled: ["media/fonts"], batches: [1], keys: [], frames: [4, 12, 20, 28, 36].map((tick) => ({ label: `t${tick}`, tick })), games: [{ name: "effects", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
files.set("Prg/effects.prg", new TextEncoder().encode(programFor(true)));
const run = runClosingFrames(plan, plan.games[0], files, bundled);
files.set("Prg/effects.prg", new TextEncoder().encode(programFor(false)));
const disabledRun = runClosingFrames(plan, plan.games[0], files, bundled);
if (run.diagnostics.length) throw new Error(JSON.stringify(run.diagnostics.slice(0, 4)));
const frameAt = (tick) => run.frames.find((f) => f.label === `t${tick}`);
for (const tick of [20, 36]) {
  const frame = frameAt(tick);
  writeFileSync(join(here, `effects-t${tick}.png`), encodeRgbaPng({ w: frame.width, h: frame.height, rgba: frame.pixels }, (s) => new Uint8Array(deflateSync(s))));
}
const results = {};
for (const { effect, x, y, light } of placements) {
  let minimumChanged = Infinity, minimumContrast = Infinity, changed = false;
  const sampledDiffs = [];
  let previous = null;
  for (const tick of [4, 12, 20, 28, 36]) {
    const frame = frameAt(tick);
    const off = disabledRun.frames.find((entry) => entry.label === `t${tick}`);
    let diff = 0, contrast = 0;
    const sample = [];
    for (let py = 0; py < CELL; py += 1) for (let px = 0; px < CELL; px += 1) {
      const at = ((y + py) * frame.width + x + px) * 4;
      const rgb = [frame.pixels[at], frame.pixels[at + 1], frame.pixels[at + 2]];
      const base = [off.pixels[at], off.pixels[at + 1], off.pixels[at + 2]];
      sample.push(...rgb);
      if (rgb.some((value, index) => value !== base[index])) {
        diff += 1;
        contrast += Math.abs(luminance(...rgb) - luminance(...base));
      }
    }
    sampledDiffs.push({ diff, contrast: diff === 0 ? 0 : contrast / diff });
    minimumChanged = Math.min(minimumChanged, diff);
    minimumContrast = Math.min(minimumContrast, diff === 0 ? 0 : contrast / diff);
    if (previous && sample.some((value, index) => value !== previous[index])) changed = true;
    previous = sample;
  }
  const key = `${effect}:${light ? "light" : "dark"}`;
  const meaningful = sampledDiffs.filter((sample) => sample.diff > 4);
  if (meaningful.length < 2) throw new Error(`${key} never shows a meaningful frame`);
  for (const sample of meaningful) {
    if (sample.diff < 8) throw new Error(`${key} has a weak non-tail frame: ${sample.diff}`);
    if (sample.contrast < 20) throw new Error(`${key} weak non-tail contrast: ${sample.contrast}`);
  }
  results[key] = { background: light ? "light" : "dark", sampledDiffs, meaningfulFrames: meaningful.length,
    animates: changed, frameReadability: frameReadability[effect] };
  if (minimumChanged === Infinity) throw new Error(`${key} was never sampled`);
  if (meaningful.length === 0) throw new Error(`${key} has no contrast to check`);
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
