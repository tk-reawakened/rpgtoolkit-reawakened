/** Consumer proof for the supplied release packs: build a scene from their .tkrpack files and render it in the engine. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createEmptyCharacter, createEmptyMainFile, decodeTexture, writeBoard, writeCharacter, writeMainFile } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../packages/editor-model/dist/scene-build.js";
import { encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const read = (p) => new Uint8Array(readFileSync(p));
const unwrap = (r, key) => { if (!r.ok) throw new Error(r.problems?.map((p) => p.message).join("; ") ?? r.error?.message ?? "failed"); return key ? r[key] : r.value ?? r; };

const PACKS = {
  "Bitmap/library/packs/epic-33-vehicles.tkrpack": "archived-vehicles",
  "Bitmap/library/packs/epic-33-street-props.tkrpack": "archived-street-props",
  "Bitmap/library/packs/epic-33-lighting.tkrpack": "archived-lighting",
  "Bitmap/library/packs/world-props-additions.tkrpack": "world-props-additions",
  "Bitmap/library/packs/traditional-extras.tkrpack": "traditional-extras",
};
const parsed = new Map();
const folders = new Map();
for (const [path, id] of Object.entries(PACKS)) {
  const dir = join(root, `content/library/${id}/files`);
  parsed.set(path, unwrap(readAssetPack(readFileSync(join(dir, path), "utf8")), "assetPack"));
  folders.set(path, dir);
}
const PLACEMENTS = [
  ["Bitmap/library/packs/epic-33-street-props.tkrpack", "solar-bench-front", 96, 288],
  ["Bitmap/library/packs/epic-33-street-props.tkrpack", "potion-vending-front", 208, 288],
  ["Bitmap/library/packs/epic-33-street-props.tkrpack", "hydrant-brass-front", 320, 288],
  ["Bitmap/library/packs/epic-33-lighting.tkrpack", "rune-lamp-single", 416, 288],
  ["Bitmap/library/packs/epic-33-vehicles.tkrpack", "mums-hatchback-south", 528, 352],
  ["Bitmap/library/packs/epic-33-vehicles.tkrpack", "touring-suv-west", 160, 416],
  ["Bitmap/library/packs/world-props-additions.tkrpack", "market-stall", 400, 352],
  ["Bitmap/library/packs/traditional-extras.tkrpack", "stone-well", 480, 352],
];
const scene = {
  contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
  floors: [{ id: "ground", tiles: [[300, 1]] }],
  tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
  placedPacks: PLACEMENTS.map(([pack, asset, x, y], index) => ({ instanceId: `p-${index}`, pack, asset, floor: "ground", x, y })),
};
const built = await buildScene({
  scenePath: "Boards/check.tkrscn", scene,
  resolvePack: async (path) => parsed.get(path) ?? null,
  readSource: async (path) => {
    for (const [packPath, dir] of folders) if (parsed.get(packPath).sources.some((s) => s.file === path)) return read(join(dir, path));
    return null;
  },
  terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
});
if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
const files = new Map(built.outputs.map((o) => [o.path, o.bytes]));
const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
files.set("Tiles/ground.tst", ground);
files.set("Boards/check.brd", unwrap(writeBoard(built.board)));
files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") })));
files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "check.brd", initChar: "hero.tem" })));
const plan = { schema: 1, seed: 5, width: 640, height: 480, maxTicks: 40, bundled: [], batches: [1], keys: [], frames: [{ label: "scene", tick: 30 }], games: [{ name: "scene", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
const run = runClosingFrames(plan, plan.games[0], files, new Map());
const frame = run.frames[0];
if (!frame) throw new Error("no frame");
writeFileSync(join(here, "previews/archived-scene-1x.png"), encodeRgbaPng({ w: frame.width, h: frame.height, rgba: frame.pixels }, (s) => new Uint8Array(deflateSync(s))));

let matched = 0, total = 0;
for (let index = 0; index < built.board.images.length; index += 1) {
  const image = built.board.images[index];
  const [packPath, assetId] = PLACEMENTS[index];
  const pack = parsed.get(packPath);
  const asset = pack.assets.find((entry) => entry.id === assetId);
  const source = pack.sources.find((entry) => entry.id === asset.visuals[0].source);
  const atlas = unwrap(decodeTexture(read(join(folders.get(packPath), source.file))));
  const [rx, ry, rw, rh] = asset.visuals[0].rect;
  for (let py = 0; py < rh; py += 1) for (let px = 0; px < rw; px += 1) {
    const i = ((ry + py) * atlas.w + rx + px) * 4;
    if ((atlas.rgba[i + 3] ?? 0) !== 255) continue;
    total += 1;
    const at = ((image.top + py) * frame.width + image.left + px) * 4;
    if (frame.pixels[at] === atlas.rgba[i] && frame.pixels[at + 1] === atlas.rgba[i + 1] && frame.pixels[at + 2] === atlas.rgba[i + 2]) matched += 1;
  }
}
console.log(JSON.stringify({ images: built.board.images.length, vectors: built.board.vectors.length, diagnostics: run.diagnostics.length, matched, total }));
if (total === 0 || matched !== total || run.diagnostics.length !== 0) process.exitCode = 1;
