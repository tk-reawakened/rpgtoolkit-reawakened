/** Render the candidate stall beside supplied props, through buildScene and the real headless engine, at 1x. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createEmptyBoard, createEmptyCharacter, createEmptyMainFile, decodeTexture, writeBoard, writeCharacter, writeMainFile } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../../../packages/editor-model/dist/scene-build.js";
import { encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";
import { deflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../../../..");
const read = (p) => new Uint8Array(readFileSync(p));
const unwrap = (r, key) => { if (!r.ok) throw new Error(r.problems?.map((p) => p.message).join("; ") ?? "failed"); return key ? r[key] : r.value ?? r; };

const supplied = unwrap(readAssetPack(readFileSync(join(root, "content/library/archived-street-props/files/Bitmap/library/packs/epic-33-street-props.tkrpack"), "utf8")), "assetPack");
const byId = new Map(supplied.assets.map((asset) => [asset.id, asset]));
const pack = {
  contract: "asset-pack", version: "1.0.0-pre.1", name: "Candidate props", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
  sources: [
    { id: "candidate", file: "Bitmap/library/props/candidate-stall.png", transparent: { mode: "alpha" } },
    { id: "street", file: "Bitmap/library/props/street-props.png", transparent: { mode: "alpha" } },
  ],
  assets: [
    { id: "candidate-stall", name: "Market stall candidate", kind: "prop", anchor: { x: 48, y: 94, snap: "bottom-center" },
      visuals: [{ source: "candidate", rect: [0, 0, 96, 96] }],
      solid: [{ label: "Footprint", closed: true, points: [[-40, -8], [40, -8], [40, 0], [-40, 0]] }] },
    ...["solar-bench-front", "potion-vending-front", "hydrant-brass-front"].map((id) => {
      const asset = byId.get(id);
      return { id, name: asset.name, kind: "prop", anchor: asset.anchor, visuals: [{ source: "street", rect: asset.visuals[0].rect }] };
    }),
  ],
};
const scene = {
  contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
  floors: [{ id: "ground", tiles: [[300, 1]] }],
  tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
  placedPacks: [
    { instanceId: "stall", pack: "Bitmap/library/packs/candidate.tkrpack", asset: "candidate-stall", floor: "ground", x: 320, y: 320 },
    { instanceId: "bench", pack: "Bitmap/library/packs/candidate.tkrpack", asset: "solar-bench-front", floor: "ground", x: 180, y: 320 },
    { instanceId: "vending", pack: "Bitmap/library/packs/candidate.tkrpack", asset: "potion-vending-front", floor: "ground", x: 440, y: 320 },
    { instanceId: "hydrant", pack: "Bitmap/library/packs/candidate.tkrpack", asset: "hydrant-brass-front", floor: "ground", x: 90, y: 320 },
  ],
};
async function runScene(groundValue) {
  const files = new Map();
  const built = await buildScene({
    scenePath: "Boards/check.tkrscn", scene,
    resolvePack: async () => pack,
    readSource: async (path) => {
      if (path === "Bitmap/library/props/candidate-stall.png") return read(join(here, "market-stall-3x3.png"));
      if (path === "Bitmap/library/props/street-props.png") return read(join(root, "content/library/archived-street-props/files/Bitmap/library/props/street-props.png"));
      return null;
    },
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
  });
  if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of built.outputs) files.set(output.path, output.bytes);
  const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(groundValue, 6);
  files.set("Tiles/ground.tst", ground);
  files.set("Boards/check.brd", unwrap(writeBoard(built.board)));
  files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") })));
  files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "check.brd", initChar: "hero.tem" })));
  const plan = { schema: 1, seed: 3, width: 640, height: 480, maxTicks: 40, bundled: [], batches: [1], keys: [], frames: [{ label: "scene", tick: 30 }], games: [{ name: "scene", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
  const run = runClosingFrames(plan, plan.games[0], files, new Map());
  const frame = run.frames[0];
  if (frame === undefined) throw new Error("no frame");
  const candidate = unwrap(decodeTexture(read(join(here, "market-stall-3x3.png"))));
  let matched = 0, total = 0;
  for (const record of built.board.images) {
    if (!record.file.includes("stall")) continue;
    for (let py = 0; py < 96; py += 1) for (let px = 0; px < 96; px += 1) {
      const i = (py * candidate.w + px) * 4;
      if ((candidate.rgba[i + 3] ?? 0) !== 255) continue;
      total += 1;
      const at = ((record.top + py) * frame.width + record.left + px) * 4;
      if (frame.pixels[at] === candidate.rgba[i] && frame.pixels[at + 1] === candidate.rgba[i + 1] && frame.pixels[at + 2] === candidate.rgba[i + 2]) matched += 1;
    }
  }
  return { frame, matched, total, diagnostics: run.diagnostics.length, images: built.board.images.length, vectors: built.board.vectors.length };
}

const light = await runScene(205);
const dark = await runScene(44);
writeFileSync(join(here, "scene-check-light-1x.png"), encodeRgbaPng({ w: light.frame.width, h: light.frame.height, rgba: light.frame.pixels }, (scan) => new Uint8Array(deflateSync(scan))));
writeFileSync(join(here, "scene-check-dark-1x.png"), encodeRgbaPng({ w: dark.frame.width, h: dark.frame.height, rgba: dark.frame.pixels }, (scan) => new Uint8Array(deflateSync(scan))));
const combined = new Uint8Array(light.frame.pixels.length * 2);
combined.set(light.frame.pixels, 0);
combined.set(dark.frame.pixels, light.frame.pixels.length);
writeFileSync(join(here, "scene-check-light-dark.png"), encodeRgbaPng({ w: 320, h: 480, rgba: new Uint8Array(0) }).length === 0 ? Buffer.alloc(0) : (() => {
  // two 640x480 frames stacked vertically into a 640x960 image
  const width = 640, height = 960;
  const rgba = new Uint8Array(width * height * 4);
  rgba.set(light.frame.pixels, 0);
  rgba.set(dark.frame.pixels, light.frame.pixels.length);
  return encodeRgbaPng({ w: width, h: height, rgba }, (scan) => new Uint8Array(deflateSync(scan)));
})());
console.log(JSON.stringify({ light: { matched: light.matched, total: light.total, diagnostics: light.diagnostics }, dark: { matched: dark.matched, total: dark.total, diagnostics: dark.diagnostics } }));

async function runReal() {
  const combined = JSON.parse(readFileSync(join(root, "media/basic-demo/workbench/combined/atlas.json"), "utf8"));
  const [sx, sy] = combined.frames["sidewalk-slab-1"].rect;
  const atlas = unwrap(decodeTexture(read(join(root, "media/basic-demo/Bitmap/epic-33-combined-atlas.png"))));
  const tile = new Uint8Array(6 + 32 * 32 * 3);
  tile[0] = 20; tile[2] = 1; tile[4] = 1;
  for (let y = 0; y < 32; y += 1) for (let x = 0; x < 32; x += 1) {
    const from = ((sy + y) * atlas.w + sx + x) * 4;
    const to = 6 + (y * 32 + x) * 3;
    tile[to] = atlas.rgba[from]; tile[to + 1] = atlas.rgba[from + 1]; tile[to + 2] = atlas.rgba[from + 2];
  }
  const files = new Map();
  const built = await buildScene({
    scenePath: "Boards/check.tkrscn", scene: { ...scene, start: { x: 300, y: 300, floor: "ground" },
      images: [{ id: "hero-scale", floor: "ground", source: "characters/hero/south-idle-keyed.png", x: 232, y: 256, transparent: [255, 0, 255] }] },
    resolvePack: async () => pack,
    readSource: async (path) => {
      if (path === "Bitmap/library/props/candidate-stall.png") return read(join(here, "market-stall-3x3.png"));
      if (path === "Bitmap/library/props/street-props.png") return read(join(root, "content/library/archived-street-props/files/Bitmap/library/props/street-props.png"));
      return null;
    },
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
  });
  if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of built.outputs) files.set(output.path, output.bytes);
  files.set("Tiles/ground.tst", tile);
  const heroFrame = unwrap(decodeTexture(read(join(root, "media/basic-demo/Bitmap/characters/hero/south-01.png"))));
  const keyed = new Uint8Array(heroFrame.w * heroFrame.h * 4);
  for (let i = 0; i < keyed.length; i += 4) {
    const alpha = heroFrame.rgba[i + 3] ?? 0;
    keyed[i] = alpha === 0 ? 255 : heroFrame.rgba[i];
    keyed[i + 1] = alpha === 0 ? 0 : heroFrame.rgba[i + 1];
    keyed[i + 2] = alpha === 0 ? 255 : heroFrame.rgba[i + 2];
    keyed[i + 3] = 255;
  }
  files.set("Bitmap/characters/hero/south-idle-keyed.png", encodeRgbaPng({ w: heroFrame.w, h: heroFrame.h, rgba: keyed }, (scan) => new Uint8Array(deflateSync(scan))));
  files.set("Boards/check.brd", unwrap(writeBoard(built.board)));
  for (const clip of ["idle-south", "walk-south"]) files.set(`Misc/characters/hero/${clip}.anm`, read(join(root, "media/basic-demo/Misc/characters/hero", `${clip}.anm`)));
  for (const frame of ["south-01", "south-02", "south-03", "south-04"]) files.set(`Bitmap/characters/hero/${frame}.png`, read(join(root, "media/basic-demo/Bitmap/characters/hero", `${frame}.png`)));
  const movements = Array(8).fill("");
  movements[0] = "characters/hero/walk-south.anm";
  const idle = Array(8).fill("");
  idle[0] = "characters/hero/idle-south.anm";
  files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: movements, idleAnimations: idle, speed: 0.15, idleTime: 0.1, battleStances: Array(6).fill("") })));
  files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "check.brd", initChar: "hero.tem" })));
  const plan = { schema: 1, seed: 3, width: 640, height: 480, maxTicks: 60, bundled: [], batches: [1], keys: [], frames: [{ label: "real", tick: 50 }], games: [{ name: "real", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
  const run = runClosingFrames(plan, plan.games[0], files, new Map());
  const frame = run.frames[0];
  if (!frame) throw new Error("no real frame");
  
  writeFileSync(join(here, "scene-check-real-1x.png"), encodeRgbaPng({ w: frame.width, h: frame.height, rgba: frame.pixels }, (scan) => new Uint8Array(deflateSync(scan))));
  return { diagnostics: run.diagnostics.length, ticks: run.ticks };
}
const real = await runReal();
console.log(JSON.stringify({ real }));

if (light.total === 0 || light.matched !== light.total || dark.matched !== dark.total) process.exitCode = 1;
