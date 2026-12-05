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
if (light.total === 0 || light.matched !== light.total || dark.matched !== dark.total) process.exitCode = 1;
