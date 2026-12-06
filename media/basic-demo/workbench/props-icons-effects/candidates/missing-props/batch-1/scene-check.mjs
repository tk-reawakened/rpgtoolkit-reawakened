/** Render batch-1 candidates beside supplied props through buildScene and the real engine. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createEmptyCharacter, createEmptyMainFile, decodeTexture, writeBoard, writeCharacter, writeMainFile } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../../../../packages/editor-model/dist/scene-build.js";
import { encodeRgbaPng, runClosingFrames } from "@tk-reawakened/runner-harness";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../../../../..");
const read = (p) => new Uint8Array(readFileSync(p));
const unwrap = (r, key) => { if (!r.ok) throw new Error(r.problems?.map((p) => p.message).join("; ") ?? "failed"); return key ? r[key] : r.value ?? r; };
const supplied = unwrap(readAssetPack(readFileSync(join(root, "content/library/archived-street-props/files/Bitmap/library/packs/epic-33-street-props.tkrpack"), "utf8")), "assetPack");
const byId = new Map(supplied.assets.map((a) => [a.id, a]));
const pack = {
  contract: "asset-pack", version: "1.0.0-pre.1", name: "Batch 1", projection: "2d", grid: { tileWidth: 32, tileHeight: 32 },
  sources: [
    { id: "well", file: "Bitmap/library/props/stone-well.png", transparent: { mode: "alpha" } },
    { id: "cart", file: "Bitmap/library/props/wooden-cart.png", transparent: { mode: "alpha" } },
    { id: "street", file: "Bitmap/library/props/street-props.png", transparent: { mode: "alpha" } },
  ],
  assets: [
    { id: "stone-well", name: "Stone well", kind: "prop", anchor: { x: 48, y: 94, snap: "bottom-center" }, visuals: [{ source: "well", rect: [0, 0, 96, 96] }], solid: [{ label: "Footprint", closed: true, points: [[-32, -8], [32, -8], [32, 0], [-32, 0]] }] },
    { id: "wooden-cart", name: "Wooden cart", kind: "prop", anchor: { x: 48, y: 94, snap: "bottom-center" }, visuals: [{ source: "cart", rect: [0, 0, 96, 96] }], solid: [{ label: "Footprint", closed: true, points: [[-40, -8], [40, -8], [40, 0], [-40, 0]] }] },
    ...["solar-bench-front", "potion-vending-front"].map((id) => ({ id, name: byId.get(id).name, kind: "prop", anchor: byId.get(id).anchor, visuals: [{ source: "street", rect: byId.get(id).visuals[0].rect }] })),
  ],
};
const scene = {
  contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
  floors: [{ id: "ground", tiles: [[300, 1]] }], tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
  placedPacks: [
    { instanceId: "well", pack: "Bitmap/library/packs/batch-1.tkrpack", asset: "stone-well", floor: "ground", x: 160, y: 300 },
    { instanceId: "cart", pack: "Bitmap/library/packs/batch-1.tkrpack", asset: "wooden-cart", floor: "ground", x: 320, y: 300 },
    { instanceId: "bench", pack: "Bitmap/library/packs/batch-1.tkrpack", asset: "solar-bench-front", floor: "ground", x: 460, y: 300 },
    { instanceId: "vending", pack: "Bitmap/library/packs/batch-1.tkrpack", asset: "potion-vending-front", floor: "ground", x: 560, y: 300 },
  ],
};
const files = new Map();
const built = await buildScene({
  scenePath: "Boards/batch-1.tkrscn", scene,
  resolvePack: async () => pack,
  readSource: async (path) => {
    if (path === "Bitmap/library/props/stone-well.png") return read(join(here, "stone-well-3x3.png"));
    if (path === "Bitmap/library/props/wooden-cart.png") return read(join(here, "wooden-cart-3x3.png"));
    if (path === "Bitmap/library/props/street-props.png") return read(join(root, "content/library/archived-street-props/files/Bitmap/library/props/street-props.png"));
    return null;
  },
  terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
});
if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
for (const output of built.outputs) files.set(output.path, output.bytes);
const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
files.set("Tiles/ground.tst", ground);
files.set("Boards/batch-1.brd", unwrap(writeBoard(built.board)));
files.set("Chrs/hero.tem", unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") })));
files.set("main.gam", unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "", initBoard: "batch-1.brd", initChar: "hero.tem" })));
const plan = { schema: 1, seed: 4, width: 640, height: 480, maxTicks: 40, bundled: [], batches: [1], keys: [], frames: [{ label: "scene", tick: 30 }], games: [{ name: "scene", dialect: "tk3", main: { file: "main.gam" }, expect: { outcome: "boots" } }] };
const run = runClosingFrames(plan, plan.games[0], files, new Map());
const frame = run.frames[0];
if (!frame) throw new Error("no frame");
writeFileSync(join(here, "scene-check-1x.png"), encodeRgbaPng({ w: frame.width, h: frame.height, rgba: frame.pixels }, (s) => new Uint8Array(deflateSync(s))));
const byKey = new Map([...files].map(([p, b]) => [p.toLowerCase().replaceAll("\\", "/"), b]));
let matched = 0, total = 0;
for (const [index, [name, file]] of [["stone-well", "stone-well-3x3.png"], ["wooden-cart", "wooden-cart-3x3.png"]].entries()) {
  const asset = built.board.images[index];
  const candidate = unwrap(decodeTexture(read(join(here, file))));
  for (let py = 0; py < 96; py += 1) for (let px = 0; px < 96; px += 1) {
    const i = (py * candidate.w + px) * 4;
    if ((candidate.rgba[i + 3] ?? 0) !== 255) continue;
    total += 1;
    const at = ((asset.top + py) * frame.width + asset.left + px) * 4;
    if (frame.pixels[at] === candidate.rgba[i] && frame.pixels[at + 1] === candidate.rgba[i + 1] && frame.pixels[at + 2] === candidate.rgba[i + 2]) matched += 1;
  }
}
console.log(JSON.stringify({ images: built.board.images.length, vectors: built.board.vectors.length, diagnostics: run.diagnostics.length, matched, total }));
if (total === 0 || matched !== total || run.diagnostics.length !== 0) process.exitCode = 1;
