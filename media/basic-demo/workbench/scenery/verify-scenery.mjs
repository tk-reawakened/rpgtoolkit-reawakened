#!/usr/bin/env node
/**
 * Build the sample boards from the released scenery packs alone, check placement geometry,
 * walk-behind, collision and door links, and render each built board to a proof PNG.
 *
 * Run after `pnpm build` at the repository root and after the producers wrote an external atlas
 * stage (`TKR_SCENERY_PACK_ROOT`) and `build-library.py --atlas-stage` published from it:
 *
 *     node media/basic-demo/workbench/scenery/verify-scenery.mjs
 *
 * Writes proof/<board>.png (2x, with collision red, walk-behind blue and door areas green)
 * and proof/report.json. Exits non-zero when a check fails.
 */
import { readFile, readdir, mkdir, writeFile, rm } from "node:fs/promises";
import { join, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { readTile, readTileset, readAssetPack, foldId } from "@tk-reawakened/native-data";
import { decodeTexture, expandTileToRgba, readTileset as readBinaryTileset } from "@tk-reawakened/core";
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../../../..");
const LIBRARY = join(REPO, "content/library");
const PROOF = join(HERE, "proof");
// Default: the exact (`blob-8-exact`) recipes. SCENERY_REDUCED=1 builds the same boards with the 47-state
// recipes and writes only their clean renders, for the side-by-side proof.
const REDUCED = process.env.SCENERY_REDUCED === "1";
const SUFFIX = REDUCED ? "" : "-exact";
const BUILD = join(await import("node:os").then((os) => os.tmpdir()), "tkr-scenery-build");
const { compileSceneProject } = await import(pathToFileURL(join(REPO, "packages/editor-model/dist/terrain-scene-project.js")).href);
const { encodeRgbaPng } = await import(pathToFileURL(join(REPO, "packages/runner-harness/dist/png.js")).href);
const { deflateRawSync } = await import("node:zlib");
const deflate = (scanlines) => {
  const body = deflateRawSync(scanlines);
  const out = new Uint8Array(body.length + 6);
  out.set([0x78, 0x9c]);
  out.set(body, 2);
  const crc = (value) => { let c = 0xffffffff; for (const byte of value) { c ^= byte; for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0); } return ((c ^ 0xffffffff) >>> 0); };
  const a = 1, b = 0;
  let adler = 1, sum = 0;
  for (const value of scanlines) { adler = (adler + value) % 65521; sum = (sum + adler) % 65521; }
  const ad = ((sum << 16) | adler) >>> 0;
  out[out.length - 4] = (ad >>> 24) & 255; out[out.length - 3] = (ad >>> 16) & 255; out[out.length - 2] = (ad >>> 8) & 255; out[out.length - 1] = ad & 255;
  void crc; void a; void b;
  return out;
};

// ------------------------------------------------------------------ inputs
async function loadLibrary() {
  const files = new Map();
  for (const pack of await readdir(LIBRARY)) {
    const root = join(LIBRARY, pack, "files");
    async function* walk(dir) {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(path); else yield path;
      }
    }
    try {
      for await (const path of walk(root)) files.set(relative(root, path).split("\\").join("/"), new Uint8Array(await readFile(path)));
    } catch { /* a pack without files yet */ }
  }
  return files;
}

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const text = (bytes) => new TextDecoder().decode(bytes);

// ------------------------------------------------------------------ helpers
const T = (set, id) => `Tiles/library/scenery/${set}/${id}.tkrtle`;
const PACK = (name) => `Bitmap/library/packs/${name}.tkrpack`;

function runs(cells, width, height) {
  const out = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const index = cells[y * width + x];
    const last = out[out.length - 1];
    if (last !== undefined && last[1] === index) last[0] += 1; else out.push([1, index]);
  }
  return out;
}

function spansOf(predicate, width, height) {
  const out = [];
  for (let y = 0; y < height; y += 1) {
    let x = 0;
    while (x < width) {
      if (!predicate(x, y)) { x += 1; continue; }
      let end = x;
      while (end + 1 < width && predicate(end + 1, y)) end += 1;
      out.push([x, y, end - x + 1]);
      x = end + 1;
    }
  }
  return out;
}

function cellOf(points) {
  const xs = points.map((p) => p[0]); const ys = points.map((p) => p[1]);
  return [Math.floor((Math.min(...xs) + Math.max(...xs)) / 2 / 32), Math.floor((Math.min(...ys) + Math.max(...ys)) / 2 / 32)];
}

const xy = (p) => (Array.isArray(p) ? p : [p.x, p.y]);

function inside(point, polygon) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = xy(polygon[i]); const [xj, yj] = xy(polygon[j]);
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// A cell index grid with a tile id per cell, plus the palette those ids need.
function grid(width, height, pick) {
  const cells = new Array(width * height).fill(0);
  const ids = [];
  const index = new Map([[null, 0]]);
  const entry = (id) => { if (!index.has(id)) { index.set(id, ids.length + 1); ids.push(id); } return index.get(id); };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) cells[y * width + x] = entry(pick(x, y));
  return { cells, palette: [ {}, ...ids.map((id) => ({ tile: id })) ] };
}

const pickBy = (seed) => (options) => (x, y) => options[createHash("sha256").update(`${seed}:${x}:${y}`).digest()[0] % options.length];

// ------------------------------------------------------------------ boards
const GRASS = ["grass-5", "grass-6", "grass-7", "grass-8"].map((id) => T("terrain-outdoor", id));
const WOOD = ["wood-floor-1", "wood-floor-2", "wood-floor-3"].map((id) => T("terrain-interior", id));
const TILEFLOOR = [T("terrain-interior", "tile-floor-1")];
const CAVEFLOOR = [T("terrain-cave", "cave-floor-2")];

function placementsFor(entries) {
  return entries.map(([instanceId, asset, pack, floor, x, y]) => ({ instanceId, asset, pack: PACK(pack), floor, x, y }));
}

// Door links: asset -> [{ board, program }]
// Send uses one-based tile coordinates: the pair below is the tile the player lands on,
// chosen one clear row in front of the partner board's door area (checked at compile time).
const LINKS = {
  "timber-cottage": { board: "cottage-bedroom", at: [7, 5], program: "cottage-door.prg" },
  "cave-entrance": { board: "cave-room", at: [10, 12], program: "cave-door.prg" },
  "awning-cafe": { board: "shop-interior", at: [10, 5], program: "shop-door.prg" },
  "stone-inn": { board: "inn-taproom", at: [9, 5], program: "inn-door.prg" },
};
const RETURNS = {
  "cottage-bedroom": { board: "woodland-route", at: [5, 9], program: "cottage-return.prg" },
  "cave-room": { board: "woodland-route", at: [31, 12], program: "cave-return.prg" },
  "shop-interior": { board: "village-green", at: [8, 13], program: "shop-return.prg" },
  "inn-taproom": { board: "village-green", at: [20, 13], program: "inn-return.prg" },
};

function scene({ name, width, height, pick, regions = [], placed = [], triggers = [], start, extraTiles = [], tileOverrides = [] }) {
  const { cells, palette } = grid(width, height, pick);
  return {
    contract: "scene", version: "1.0.0-pre.2", name, projection: "2d",
    size: { width, height },
    floors: [{ id: "ground", tiles: runs(cells, width, height) }],
    tilePalette: palette,
    ...(regions.length ? { terrainRegions: regions } : {}),
    ...(tileOverrides.length ? { tileOverrides } : {}),
    ...(placed.length ? { placedPacks: placed } : {}),
    ...(triggers.length ? { triggers } : {}),
    start,
  };
}

function trigger(id, points, program) {
  return { id, floor: "ground", program, points: points.map((p) => [Math.round(p[0]), Math.round(p[1])]), closed: true };
}

// Door areas follow the pack's recorded entrance rectangles, exactly as a creator uses them.
function doorTriggers(asset, manifest, x, y, program) {
  const record = manifest.buildings.find((entry) => entry.id === asset);
  if (!record?.door) return null;
  return trigger(`${asset}-door`, record.door.map(([dx, dy]) => [x + dx, y + dy]), program);
}

function buildBoards(manifest) {
  const boards = {};
  const programs = {};

  // Woodland route: grass, a dirt path, a pond, trees and two buildings.
  const w = 36, h = 24;
  const path = (x, y) => (y >= 18 && x >= 3 && x <= 6) || (x === 5 && y >= 10) || (y === 10 && x >= 5 && x <= 15) || (x === 15 && y >= 4 && y <= 10) || (y === 4 && x >= 15 && x <= 26);
  const pond = (x, y) => ((x - 28) / 5) ** 2 + ((y - 17) / 3) ** 2 <= 1;
  const woodlandPlaced = placementsFor([
    ["cottage", "timber-cottage", "scenery-buildings", "ground", 5 * 32, 8 * 32],
    ["cave", "cave-entrance", "scenery-buildings", "ground", 31 * 32, 9 * 32],
    ["shelter", "woodland-shelter", "scenery-buildings", "ground", 21 * 32, 14 * 32],
    ["oak-1", "autumn-oak", "scenery-nature", "ground", 12 * 32, 4 * 32],
    ["oak-2", "autumn-oak", "scenery-nature", "ground", 26 * 32, 20 * 32],
    ["pine-1", "pine", "scenery-nature", "ground", 2 * 32, 4 * 32],
    ["pine-2", "pine", "scenery-nature", "ground", 33 * 32, 3 * 32],
    ["pine-3", "pine", "scenery-nature", "ground", 9 * 32, 21 * 32],
    ["birch-1", "birch", "scenery-nature", "ground", 20 * 32, 3 * 32],
    ["dead-1", "dead-tree", "scenery-nature", "ground", 33 * 32, 22 * 32],
    ["boulder-1", "boulder", "scenery-nature", "ground", 17 * 32, 19 * 32],
    ["log-1", "fallen-log", "scenery-nature", "ground", 24 * 32, 8 * 32],
    ["shrub-1", "blossom-shrub", "scenery-nature", "ground", 7 * 32, 14 * 32],
    ["shrub-2", "berry-bush", "scenery-nature", "ground", 2 * 32, 15 * 32],
    ["fern-1", "fern-clump", "scenery-nature", "ground", 30 * 32, 12 * 32],
    ["flowers-1", "daisies", "scenery-nature", "ground", 12 * 32, 13 * 32],
    ["flowers-2", "poppies", "scenery-nature", "ground", 26 * 32, 12 * 32],
    ["flowers-3", "sunflowers", "scenery-nature", "ground", 19 * 32, 21 * 32],
    ["fern-2", "fern-clump", "scenery-nature", "ground", 34 * 32, 16 * 32],
  ]);
  const woodlandDoors = [
    doorTriggers("timber-cottage", manifest, 5 * 32, 8 * 32, LINKS["timber-cottage"].program),
    doorTriggers("cave-entrance", manifest, 31 * 32, 9 * 32, LINKS["cave-entrance"].program),
  ].filter(Boolean);
  boards["woodland-route"] = scene({
    name: "Woodland route", width: w, height: h, pick: pickBy("woodland")(GRASS),
    regions: [
      { id: "path", floor: "ground", terrain: { tileset: "Tiles/library/scenery/terrain-outdoor.tkrtst", terrain: `dirt-on-grass${SUFFIX}` }, coverage: { shape: "tile-grid", spans: spansOf(path, w, h) } },
      { id: "pond", floor: "ground", terrain: { tileset: "Tiles/library/scenery/terrain-outdoor.tkrtst", terrain: `water-on-grass${SUFFIX}` }, coverage: { shape: "tile-grid", spans: spansOf(pond, w, h) } },
    ],
    placed: woodlandPlaced, triggers: woodlandDoors, start: { x: 6 * 32, y: 21 * 32, floor: "ground" },
  });

  // Village green: paving, road, the modern shop and other assemblies.
  const vw = 30, vh = 20;
  const square = (x, y) => x >= 3 && x <= 20 && y >= 3 && y <= 13;
  const road = (x, y) => square(x, y) && x >= 5 && x <= 18 && y >= 9 && y <= 11;
  const villagePlaced = placementsFor([
    ["house", "slate-porch-house", "scenery-buildings", "ground", 6 * 32, 6 * 32],
    ["cafe", "awning-cafe", "scenery-buildings", "ground", 15 * 32, 6 * 32],
    ["school", "crested-civic-entrance", "scenery-buildings", "ground", 25 * 32, 7 * 32],
    ["inn", "stone-inn", "scenery-buildings", "ground", 7 * 32, 17 * 32],
    ["clubhouse", "clubhouse", "scenery-buildings", "ground", 20 * 32, 17 * 32],
    ["tree-1", "fruit-tree", "scenery-nature", "ground", 3 * 32, 7 * 32],
    ["tree-2", "fruit-tree", "scenery-nature", "ground", 12 * 32, 15 * 32],
    ["flowers-1", "lavender", "scenery-nature", "ground", 4 * 32, 15 * 32],
    ["flowers-2", "daisies", "scenery-nature", "ground", 18 * 32, 15 * 32],
    ["shrub-1", "holly-bush", "scenery-nature", "ground", 28 * 32, 15 * 32],
    ["cairn", "cairn", "scenery-nature", "ground", 29 * 32, 4 * 32],
  ]);
  const villageDoors = [
    doorTriggers("awning-cafe", manifest, 15 * 32, 6 * 32, LINKS["awning-cafe"].program),
    doorTriggers("stone-inn", manifest, 7 * 32, 17 * 32, LINKS["stone-inn"].program),
  ].filter(Boolean);
  boards["village-green"] = scene({
    name: "Village green", width: vw, height: vh, pick: pickBy("village")(GRASS),
    regions: [
      { id: "square", floor: "ground", terrain: { tileset: "Tiles/library/scenery/terrain-outdoor.tkrtst", terrain: `paving-on-grass${SUFFIX}` }, coverage: { shape: "tile-grid", spans: spansOf(square, vw, vh) } },
      { id: "road", floor: "ground", terrain: { tileset: "Tiles/library/scenery/terrain-outdoor.tkrtst", terrain: `road-on-paving${SUFFIX}` }, coverage: { shape: "tile-grid", spans: spansOf(road, vw, vh) } },
    ],
    placed: villagePlaced, triggers: villageDoors,
    start: { x: 3 * 32, y: 18 * 32, floor: "ground" },
  });

  // Cave room: cave floor with a rock wall all round, dressing and an exit.
  const cw = 20, ch = 14;
  const floorArea = (x, y) => x >= 1 && y >= 1 && x <= cw - 2 && y <= ch - 2;
  const cavePlaced = placementsFor([
    ["stalagmites", "stalagmite-cluster", "scenery-cave-dressing", "ground", 6 * 32, 8 * 32],
    ["stalagmite", "stalagmite-tall", "scenery-cave-dressing", "ground", 13 * 32, 5 * 32],
    ["crystals-blue", "crystals-blue", "scenery-cave-dressing", "ground", 16 * 32, 5 * 32],
    ["crystals-amber", "crystals-amber", "scenery-cave-dressing", "ground", 4 * 32, 4 * 32],
    ["mushrooms", "mushrooms-glow", "scenery-cave-dressing", "ground", 9 * 32, 4 * 32],
    ["mushrooms-red", "mushrooms-red", "scenery-cave-dressing", "ground", 14 * 32, 9 * 32],
    ["rubble", "rubble-pile", "scenery-cave-dressing", "ground", 8 * 32, 10 * 32],
    ["support", "mine-support", "scenery-cave-dressing", "ground", 10 * 32, 12 * 32],
  ]);
  boards["cave-room"] = scene({
    name: "Cave room", width: cw, height: ch, pick: () => T("terrain-cave", "cave-wall-2"),
    regions: [{ id: "floor", floor: "ground", terrain: { tileset: "Tiles/library/scenery/terrain-cave.tkrtst", terrain: `floor-in-cave-wall${SUFFIX}` }, coverage: { shape: "tile-grid", spans: spansOf(floorArea, cw, ch) } }],
    placed: cavePlaced,
    triggers: [trigger("cave-exit", [[9 * 32, 11 * 32], [11 * 32, 11 * 32], [11 * 32, 12 * 32], [9 * 32, 12 * 32]], RETURNS["cave-room"].program)],
    start: { x: 10 * 32, y: 6 * 32, floor: "ground" },
  });

  // Shop interior: tiled floor, archived wall modules, shop fittings, door out.
  const sw = 20, sh = 12;
  const shopPlaced = [];
  const shopDoorX = 10 * 32;
  for (let i = 0; i < 7; i += 1) {
    const x = 48 + i * 96;
    if (x + 48 > sw * 32) break;
    if (Math.abs(x - shopDoorX) < 96) continue;      // doorway gap: no panel behind the door
    shopPlaced.push(...placementsFor([[`wall-${i}`, "plaster-wall-a", "scenery-building-parts", "ground", x, 3 * 32]]));
  }
  shopPlaced.push(...placementsFor([
    ["door", "door-amber", "scenery-building-parts", "ground", 10 * 32, 3 * 32],
    ["shelf-1", "shelf-goods", "scenery-furniture", "ground", 4 * 32, 6 * 32],
    ["shelf-2", "shelf-potions", "scenery-furniture", "ground", 8 * 32, 6 * 32],
    ["counter", "counter-register", "scenery-furniture", "ground", 13 * 32, 7 * 32],
    ["case", "case-display", "scenery-furniture", "ground", 9 * 32, 10 * 32],
    ["cooler", "cooler-drinks", "scenery-furniture", "ground", 16 * 32, 6 * 32],
    ["plant", "plant-monstera", "scenery-furniture", "ground", 17 * 32, 4 * 32],
    ["mat", "mat-door", "scenery-furniture", "ground", 10 * 32, 4 * 32],
  ]));
  const doorRecord = manifest.buildingParts.find((entry) => entry.id === "door-amber");
  boards["shop-interior"] = scene({
    name: "Shop interior", width: sw, height: sh, pick: () => TILEFLOOR[0],
    placed: shopPlaced, start: { x: 10 * 32, y: 6 * 32, floor: "ground" },
    triggers: [trigger("shop-exit", doorRecord.door.map(([dx, dy]) => [10 * 32 + dx, 3 * 32 + dy]), RETURNS["shop-interior"].program)],
  });

  // Cottage bedroom: wood floor, plaster walls, cottage furnishings, door back to the route.
  const bw = 14, bh = 11;
  const bedroomPlaced = [];
  const bedroomDoorX = 7 * 32;
  for (let i = 0; i < 5; i += 1) {
    const x = 48 + i * 96;
    if (x + 48 > bw * 32) break;
    if (Math.abs(x - bedroomDoorX) < 96) continue;
    bedroomPlaced.push(...placementsFor([[`wall-${i}`, "plaster-wall-a", "scenery-building-parts", "ground", x, 2 * 32]]));
  }
  bedroomPlaced.push(...placementsFor([
    ["door", "door-plank", "scenery-building-parts", "ground", 7 * 32, 2 * 32],
    ["bed", "bed-single-quilt", "scenery-furniture", "ground", 3 * 32, 5 * 32],
    ["wardrobe", "wardrobe-timber", "scenery-furniture", "ground", 11 * 32, 5 * 32],
    ["table", "table-cloth-candle", "scenery-furniture", "ground", 7 * 32, 8 * 32],
    ["chair", "chair-high-back", "scenery-furniture", "ground", 9 * 32, 8 * 32],
    ["rug", "rug-round-woven", "scenery-furniture", "ground", 7 * 32, 6 * 32],
    ["shelf", "bookshelf-tall", "scenery-furniture", "ground", 2 * 32, 9 * 32],
  ]));
  const plankRecord = manifest.buildingParts.find((entry) => entry.id === "door-plank");
  boards["cottage-bedroom"] = scene({
    name: "Cottage bedroom", width: bw, height: bh, pick: () => WOOD[0],
    placed: bedroomPlaced, start: { x: 7 * 32, y: 4 * 32, floor: "ground" },
    triggers: [trigger("cottage-exit", plankRecord.door.map(([dx, dy]) => [7 * 32 + dx, 2 * 32 + dy]), RETURNS["cottage-bedroom"].program)],
  });

  // Inn taproom: wood floor, stone walls, bar, fireplace and tables.
  const iw = 18, ih = 12;
  const innPlaced = [];
  const innDoorX = 9 * 32;
  for (let i = 0; i < 5; i += 1) {
    const x = 48 + i * 96;
    if (x + 48 > iw * 32) break;
    if (Math.abs(x - innDoorX) < 96) continue;
    innPlaced.push(...placementsFor([[`wall-${i}`, "plaster-wall-b", "scenery-building-parts", "ground", x, 2 * 32]]));
  }
  innPlaced.push(...placementsFor([
    ["door", "door-arched-double", "scenery-building-parts", "ground", 9 * 32, 2 * 32],
    ["bar", "bar-counter-taps", "scenery-furniture", "ground", 5 * 32, 6 * 32],
    ["barrel-1", "barrel-iron-hooped", "scenery-furniture", "ground", 2 * 32, 8 * 32],
    ["barrel-2", "barrel-iron-hooped", "scenery-furniture", "ground", 3 * 32, 8 * 32],
    ["fireplace", "fireplace-stone", "scenery-furniture", "ground", 14 * 32, 5 * 32],
    ["table-1", "table-cloth-candle", "scenery-furniture", "ground", 12 * 32, 9 * 32],
    ["bench-1", "bench-plank", "scenery-furniture", "ground", 6 * 32, 9 * 32],
    ["stool", "stool-round", "scenery-furniture", "ground", 8 * 32, 7 * 32],
    ["crates", "crates-sack", "scenery-furniture", "ground", 16 * 32, 8 * 32],
  ]));
  boards["inn-taproom"] = scene({
    name: "Inn taproom", width: iw, height: ih, pick: (x, y) => WOOD[(x + 2 * y) % WOOD.length],
    placed: innPlaced, start: { x: 9 * 32, y: 5 * 32, floor: "ground" },
    triggers: [trigger("inn-exit", plankRecord.door.map(([dx, dy]) => [9 * 32 + dx, 2 * 32 + dy]), RETURNS["inn-taproom"].program)],
  });

  return { boards, programs };
}

function programFor(entry) {
  const at = entry.at; const board = entry.board;
  return `Send("${board}.brd", ${at[0]}, ${at[1]}, 1);\n`;
}

// ------------------------------------------------------------------ rendering

const tilesetCache = new Map();
const tilesetTargetCache = new Map();
async function tileset(path) {
  if (!tilesetCache.has(path)) {
    const bytes = files.get(path);
    const read = readTileset(text(bytes));
    if (!read.ok) throw new Error(`cannot read ${path}`);
    const slots = new Map();
    for (const slot of read.tileset.outputBinding.slots) slots.set(slot.slot, slot.tile);
    tilesetCache.set(path, slots);
    tilesetTargetCache.set(path, read.tileset.outputBinding.target.split("\\").join("/"));
  }
  return tilesetCache.get(path);
}

async function compiledTileImage(setPath, slot, built) {
  const slots = await tileset(setPath);
  const tilePath = slots.get(slot);
  if (!tilePath) throw new Error(`missing slot ${slot} in ${setPath}`);
  const target = tilesetTargetCache.get(setPath);
  const compiled = built.built.outputs.find((output) => output.path === target)?.bytes;
  if (!compiled) throw new Error(`missing compiled tileset output ${target}`);
  const decoded = readBinaryTileset(compiled);
  if (!decoded.ok) throw new Error(`cannot decode compiled tileset ${target}`);
  const expanded = expandTileToRgba(decoded.value, slot - 1);
  if (!expanded.ok) throw new Error(`cannot expand compiled tile ${slot} from ${target}`);
  const { size } = decoded.value.detail;
  const rgba = new Uint8Array(size * size * 4);
  for (let x = 0; x < size; x += 1) for (let y = 0; y < size; y += 1) {
    const source = (x * size + y) * 4;
    const destination = (y * size + x) * 4;
    rgba.set(expanded.value.subarray(source, source + 4), destination);
  }
  return {
    id: tilePath.split("/").at(-1).replace(/\.tkrtle$/, ""),
    sample: { image: { w: size, h: size, rgba }, x: 0, y: 0, w: size, h: size },
  };
}

async function checkCompiledOutdoorJoins(name, board, built, check) {
  const tileCache = new Map();
  const at = async (x, y) => {
    const index = board.tileMatrix[y * board.sizeX + x];
    if (!index) return null;
    const reference = (board.lut[index] ?? "").split("\\").join("/");
    const match = /^(.*)\.tst(\d+)$/.exec(reference);
    if (!match || !match[1].includes("terrain-outdoor")) return null;
    const setPath = `Tiles/${match[1]}.tkrtst`;
    const slot = Number(match[2]);
    const key = `${setPath}:${slot}`;
    if (!tileCache.has(key)) tileCache.set(key, await compiledTileImage(setPath, slot, built));
    return tileCache.get(key);
  };
  const edgeDifference = (first, second, direction) => {
    for (let offset = 0; offset < 32; offset += 1) {
      const a = direction === "east"
        ? pixel(first.sample.image, first.sample.x + 31, first.sample.y + offset)
        : pixel(first.sample.image, first.sample.x + offset, first.sample.y + 31);
      const b = direction === "east"
        ? pixel(second.sample.image, second.sample.x, second.sample.y + offset)
        : pixel(second.sample.image, second.sample.x + offset, second.sample.y);
      if (a.some((channel, index) => channel !== b[index])) return { offset, a, b };
    }
    return null;
  };
  let grassTiles = 0, joins = 0, mismatches = 0, firstMismatch = "";
  for (let y = 0; y < board.sizeY; y += 1) for (let x = 0; x < board.sizeX; x += 1) {
    const first = await at(x, y);
    if (first?.id.startsWith("grass-")) {
      grassTiles += 1;
      if (!/^grass-[5-8]$/.test(first.id)) check(false, `${name}: compiled grass uses seam-compatible variant`, `${first.id} at (${x}, ${y})`);
    }
    for (const [dx, dy, direction] of [[1, 0, "east"], [0, 1, "south"]]) {
      if (x + dx >= board.sizeX || y + dy >= board.sizeY) continue;
      const second = await at(x + dx, y + dy);
      if (first === null || second === null) continue;
      joins += 1;
      const difference = edgeDifference(first, second, direction);
      if (difference) {
        mismatches += 1;
        if (!firstMismatch) firstMismatch = `${first.id} (${x},${y}) ${direction} ${second.id} (${x + dx},${y + dy}), offset ${difference.offset}: ${difference.a} != ${difference.b}`;
      }
    }
  }
  check(grassTiles > 0, `${name}: compiled scene uses appended seam-compatible grass`);
  // Exact recipes: no mismatching join. Reduced recipes: exactly the recorded count, so neither a new
  // mismatch nor a silent improvement passes unnoticed (the baseline must be updated deliberately).
  const expected = REDUCED ? KNOWN_REDUCED_JOIN_MISMATCHES[name] : 0;
  check(joins > 0 && mismatches === expected, `${name}: compiled outdoor tile joins ${REDUCED ? "equal the recorded 47-state count" : "match"}`,
    `${joins} joins, ${mismatches} mismatches (expected ${expected})${firstMismatch && mismatches ? `; ${firstMismatch}` : ""}`);
}

// A terrain nested inside another needs no override ring (#4747): every paved cell next to the nested
// road that lies fully inside the paved square shows plain paving, never the paving-outside-grass edge.
async function checkNestedRing(name, board, built, check) {
  const slots = await tileset("Tiles/library/scenery/terrain-outdoor.tkrtst");
  const idAt = (x, y) => {
    const index = board.tileMatrix[y * board.sizeX + x];
    if (!index) return null;
    const match = /^(.*)\.tst(\d+)$/.exec((board.lut[index] ?? "").split("\\").join("/"));
    if (!match || !match[1].includes("terrain-outdoor")) return null;
    return slots.get(Number(match[2]))?.split("/").at(-1).replace(/\.tkrtle$/, "") ?? null;
  };
  let road = 0, ring = 0, wrong = "";
  for (let y = 0; y < board.sizeY; y += 1) for (let x = 0; x < board.sizeX; x += 1) {
    if (!(idAt(x, y) ?? "").startsWith("road-on-paving")) continue;
    road += 1;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= board.sizeX || ny >= board.sizeY) continue;
      const neighbours = [];
      for (let cy = -1; cy <= 1; cy += 1) for (let cx = -1; cx <= 1; cx += 1) neighbours.push(idAt(nx + cx, ny + cy) ?? "");
      // Only a cell whose whole neighbourhood is paving or road lies wholly inside the square.
      if (!neighbours.every((id) => id === "" || id.startsWith("paving") || id.startsWith("road-"))) continue;
      const id = idAt(nx, ny) ?? "";
      if (!id.startsWith("paving")) continue;
      ring += 1;
      if (!/^paving-[34]$/.test(id) && !wrong) wrong = `${id} at (${nx},${ny}) beside the road`;
    }
  }
  check(road > 0 && ring > 0 && wrong === "", `${name}: the ring around the nested road is plain paving, not the square's outer edge`, wrong || `${road} road cells, ${ring} paved neighbours`);
}

function pixel(image, x, y) {
  if (x < 0 || y < 0 || x >= image.w || y >= image.h) return [0, 0, 0, 0];
  const at = (y * image.w + x) * 4;
  return [image.rgba[at], image.rgba[at + 1], image.rgba[at + 2], image.rgba[at + 3]];
}

async function renderBoard(name, board, built, library, { overlays = true, suffix = "" } = {}) {
  const scale = 1;
  const width = board.sizeX * 32 * scale;
  const height = board.sizeY * 32 * scale;
  const out = new Uint8Array(width * height * 4).fill(0);
  const put = (x, y, [r, g, b, a]) => {
    if (x < 0 || y < 0 || x >= width || y >= height || a === 0) return;
    const at = (y * width + x) * 4;
    const alpha = a / 255;
    out[at] = Math.round(r * alpha + out[at] * (1 - alpha));
    out[at + 1] = Math.round(g * alpha + out[at + 1] * (1 - alpha));
    out[at + 2] = Math.round(b * alpha + out[at + 2] * (1 - alpha));
    out[at + 3] = 255;
  };
  // Tiles.
  const cells = board.tileMatrix;
  for (let y = 0; y < board.sizeY; y += 1) for (let x = 0; x < board.sizeX; x += 1) {
    const index = cells[y * board.sizeX + x];
    if (!index) continue;
    const reference = (board.lut[index] ?? "").split("\\").join("/");
    const match = /^(.*)\.tst(\d+)$/.exec(reference);
    if (!match) continue;
    const tile = await compiledTileImage(`Tiles/${match[1]}.tkrtst`, Number(match[2]), built);
    for (let sy = 0; sy < tile.sample.h; sy += 1) for (let sx = 0; sx < tile.sample.w; sx += 1) {
      const px = pixel(tile.sample.image, tile.sample.x + sx, tile.sample.y + sy);
      for (let dy = 0; dy < scale; dy += 1) for (let dx = 0; dx < scale; dx += 1) put((x * 32 + sx) * scale + dx, (y * 32 + sy) * scale + dy, px);
    }
  }
  // Board images from the build outputs.
  for (const image of board.images) {
    const path = `Bitmap/${image.file.split("\\").join("/")}`;
    const bytes = built.built.outputs.find((o) => o.path === path)?.bytes
      ?? files.get(path);
    if (!bytes) continue;
    const decoded = decodeTexture(bytes, image.file);
    if (!decoded.ok) continue;
    const key = [image.transparent.r, image.transparent.g, image.transparent.b];
    for (let sy = 0; sy < decoded.value.h; sy += 1) for (let sx = 0; sx < decoded.value.w; sx += 1) {
      const px = pixel(decoded.value, sx, sy);
      const transparent = px[0] === key[0] && px[1] === key[1] && px[2] === key[2];
      if (transparent) continue;
      for (let dy = 0; dy < scale; dy += 1) for (let dx = 0; dx < scale; dx += 1) put((image.left + sx) * scale + dx, (image.top + sy) * scale + dy, px);
    }
  }
  // Visual seams: the colour step across a cell boundary must stay inside the range of
  // ordinary steps between neighbouring pixels of the same board.
  const step = (x0, y0, x1, y1) => {
    let sum = 0;
    for (let y = 0; y < height; y += 1) {
      for (let d = 0; d < 3; d += 1) sum += Math.abs(out[(y * width + x0) * 4 + d] - out[(y * width + x1) * 4 + d]);
    }
    return sum / (height * 3);
  };
  let boundary = 0, boundaries = 0, interior = 0, interiors = 0;
  for (let x = 32; x < width; x += 32) { boundary += step(x - 1, 0, x, 0); boundaries += 1; }
  for (let x = 2; x < width; x += 1) if (x % 32 !== 0) { interior += step(x - 1, 0, x, 0); interiors += 1; }
  const seam = { boundary: boundary / Math.max(1, boundaries), interior: interior / Math.max(1, interiors) };
  seam.ratio = seam.boundary / Math.max(0.001, seam.interior);
  if (overlays) {
    // Overlays: collision red, walk-behind blue, door areas green.
    const line = (a, b, colour, widthPx = 1) => {
      const steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      for (let i = 0; i <= steps; i += 1) {
        const x = Math.round(a[0] + ((b[0] - a[0]) * i) / (steps || 1));
        const y = Math.round(a[1] + ((b[1] - a[1]) * i) / (steps || 1));
        for (let d = 0; d < widthPx; d += 1) put(x * scale + d, y * scale, colour);
      }
    };
    for (const vector of board.vectors) {
      const colour = vector.type === 1 ? [255, 64, 64, 210] : vector.type === 2 ? [80, 140, 255, 160] : null;
      if (!colour) continue;
      for (let i = 1; i < vector.points.length; i += 1) line(xy(vector.points[i - 1]), xy(vector.points[i]), colour, 2);
    }
    for (const program of board.programs) {
      if (program.points.length < 2) continue;
      for (let i = 1; i < program.points.length; i += 1) line(xy(program.points[i - 1]), xy(program.points[i]), [80, 235, 120, 230], 2);
      line(xy(program.points[program.points.length - 1]), xy(program.points[0]), [80, 235, 120, 230], 2);
    }
  }
  const outputName = `${name}${suffix}`;
  const png = encodeRgbaPng({ w: width, h: height, rgba: out }, (scanlines) => deflate(scanlines));
  await writeFile(join(PROOF, `${outputName}.png`), png);
  if (overlays) check(seam.ratio <= 2.5 && seam.boundary <= 24, `${name}: cell boundaries look continuous`, `boundary ${seam.boundary.toFixed(1)} vs interior ${seam.interior.toFixed(1)} (ratio ${seam.ratio.toFixed(2)})`);
  return { png: `proof/${outputName}.png`, seam };
}


// ------------------------------------------------------------------ main
const files = await loadLibrary();
const manifest = JSON.parse(await readFile(join(HERE, "library.json"), "utf8"));
const { boards } = buildBoards(manifest);

// Programs: every door trigger names a file that exists and sends to a real board.
const programs = {};
for (const target of Object.values(LINKS)) programs[target.program] = programFor(target);
for (const target of Object.values(RETURNS)) programs[target.program] = programFor(target);

const { createMemoryPlatformServices } = await import("@tk-reawakened/platform-services/testing");
const report = { boards: {}, checks: [], failures: [] };
// Outputs of an earlier run must never survive a run that fails before rewriting them.
for (const name of await readdir(PROOF).catch(() => [])) {
  if (REDUCED ? name.endsWith("-reduced-clean.png") : (name === "report.json" || name.endsWith("-clean.png") && !name.endsWith("-reduced-clean.png"))) await rm(join(PROOF, name));
}
// The 47-state recipes keep their recorded omitted-diagonal limitation (#4700, #4730): exactly this many
// mismatching joins per board. Any other count, and every other failure, still fails a reduced run.
const KNOWN_REDUCED_JOIN_MISMATCHES = { "woodland-route": 73, "village-green": 46 };
const compiled = {};
const check = (ok, label, detail = "") => {
  report.checks.push({ ok, label, detail });
  if (!ok) report.failures.push(`${label}${detail ? `: ${detail}` : ""}`);
  return ok;
};

await mkdir(PROOF, { recursive: true });

for (const [name, sceneText] of Object.entries(boards)) {
  const scene = { ...sceneText };
  const fsFiles = {};
  for (const [path, bytes] of files) fsFiles[path] = bytes;
  fsFiles[`Boards/${name}.tkrscn`] = new TextEncoder().encode(JSON.stringify(scene, null, 1));
  for (const [file, body] of Object.entries(programs)) fsFiles[`Prg/${file}`] = new TextEncoder().encode(body);
  const { fs } = createMemoryPlatformServices({ files: fsFiles });
  const built = await compileSceneProject({ projectId: "scenery-samples", signal: new AbortController().signal, checkInputState: null, fs, scenePath: `Boards/${name}.tkrscn` });
  const where = `Boards/${name}.tkrscn`;
  if (!built.ok) {
    const messages = built.problems.map((p) => `${p.path}: ${p.message}`).join("; ");
    report.boards[name] = { ok: false, problems: messages };
    check(false, `${name}: builds`, messages.slice(0, 2400));
    continue;
  }
  const board = built.built.board;
  compiled[name] = board;
  if (name === "woodland-route" || name === "village-green") await checkCompiledOutdoorJoins(name, board, built, check);
  if (name === "village-green") {
    check(!(scene.tileOverrides?.length), `${name}: no per-cell overrides (the nested road resolves through the terrain)`);
    await checkNestedRing(name, board, built, check);
  }
  const info = { ok: true, size: [board.sizeX, board.sizeY], images: board.images.length, vectors: board.vectors.length, programs: board.programs.length };
  report.boards[name] = info;

  // Every placement's vectors exist with the asset's own relative points at the anchor.
  for (const placement of scene.placedPacks ?? []) {
    const packBytes = files.get(placement.pack);
    if (!packBytes) { check(false, `${name}: pack ${placement.pack} present`); continue; }
    const read = readAssetPack(text(packBytes));
    const asset = read.ok ? read.assetPack.assets.find((a) => a.id === placement.asset) : undefined;
    if (!asset) { check(false, `${name}: asset ${placement.asset} in ${placement.pack}`); continue; }
    const expectedSolid = asset.solid?.length ?? 0;
    const expectedUnder = asset.under?.length ?? 0;
    const near = (type, count, points) => board.vectors.filter((v) => v.type === type && v.points.length === points.length
      && v.points.every((p, i) => Math.abs(xy(p)[0] - (placement.x + points[i][0])) <= 1 && Math.abs(xy(p)[1] - (placement.y + points[i][1])) <= 1)).length;
    const solidHit = (asset.solid ?? []).filter((v) => near(1, 0, v.points) === 1).length;
    const underHit = (asset.under ?? []).filter((v) => near(2, 0, v.points) === 1).length;
    check(solidHit === expectedSolid && underHit === expectedUnder, `${name}: ${placement.instanceId} collision and walk-behind`, `solid ${solidHit}/${expectedSolid}, under ${underHit}/${expectedUnder}`);
  }

  // Every trigger's program exists and sends to a board that this sample set builds.
  for (const trigger of scene.triggers ?? []) {
    const file = programs[trigger.program];
    const exists = file !== undefined;
    check(exists, `${name}: trigger ${trigger.id} program ${trigger.program} exists`);
    if (!exists) continue;
    const match = /Send\("([^"]+\.brd)",\s*(\d+),\s*(\d+),\s*(\d+)\)/.exec(file);
    check(match !== null, `${name}: ${trigger.program} sends to a board`);
    if (!match) continue;
    const target = match[1].replace(/\.brd$/, "");
    check(target in boards, `${name}: ${trigger.id} sends to a built board`, target);
    // The destination cell is inside the board and not inside a solid vector there.
    const insideOwn = trigger.points.every(([x, y]) => x >= 0 && y >= 0 && x < board.sizeX * 32 && y < board.sizeY * 32);
    check(insideOwn, `${name}: ${trigger.id} area lies inside the board`);
    const centre = cellOf(trigger.points);
    const solidAt = board.vectors.some((v) => v.type === 1 && inside([centre[0] * 32 + 16, centre[1] * 32 + 28], v.points));
    check(!solidAt, `${name}: ${trigger.id} is reachable (not inside collision)`);
  }

  // No solid vector overlaps a start position.
  const start = [board.properties.start.x + 16, board.properties.start.y + 28];
  check(!board.vectors.some((v) => v.type === 1 && inside(start, v.points)), `${name}: start is not inside collision`);

  // Behaviour: every door area is reachable on foot from the start without crossing collision.
  const blocked = (x, y) => board.vectors.some((v) => v.type === 1 && inside([x * 32 + 16, y * 32 + 28], v.points));
  const startCell = [Math.floor(board.properties.start.x / 32), Math.floor(board.properties.start.y / 32)];
  const seen = new Set([startCell.join()]); const queue = [startCell];
  while (queue.length) {
    const [x, y] = queue.pop();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, key = `${nx},${ny}`;
      if (nx < 0 || ny < 0 || nx >= board.sizeX || ny >= board.sizeY || seen.has(key) || blocked(nx, ny)) continue;
      seen.add(key); queue.push([nx, ny]);
    }
  }
  info.reachableCells = seen.size;
  for (const each of scene.triggers ?? []) {
    check(seen.has(cellOf(each.points).join()), `${name}: ${each.id} reachable on foot from start`);
  }

  // Keep the built files for inspection (outside the repository; they are regenerated).
  for (const output of built.built.outputs) {
    const path = join(BUILD, name, output.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, output.bytes);
  }
  if (REDUCED) {
    if (name === "woodland-route" || name === "village-green" || name === "cave-room") await renderBoard(`${name}-reduced-clean`, board, built, files, { overlays: false });
    continue;
  }
  const render = await renderBoard(name, board, built, files);
  info.png = render.png; info.seam = render.seam;
  if (name === "woodland-route" || name === "village-green" || name === "cave-room") {
    const clean = await renderBoard(`${name}-clean`, board, built, files, { overlays: false });
    info.cleanPng = clean.png;
  }
}

// Destination proof: every Send lands on a walkable tile of the built target board.
for (const [from, scene] of Object.entries(boards)) {
  for (const each of scene.triggers ?? []) {
    const body = programs[each.program];
    const match = body === undefined ? null : /Send\("([^"]+)\.brd",\s*(\d+),\s*(\d+)/.exec(body);
    if (!match) continue;
    const target = compiled[match[1]];
    if (!target) continue;
    const centre = [(Number(match[2]) - 1) * 32 + 16, (Number(match[3]) - 1) * 32 + 28];
    const solid = target.vectors.some((v) => v.type === 1 && inside(centre, v.points));
    check(!solid, `${from}: ${each.id} lands on walkable ground in ${match[1]}`, `tile ${match[2]},${match[3]}`);
  }
}

if (REDUCED) {
  console.log(JSON.stringify({ reduced: true, checks: report.checks.length, failures: report.failures }, null, 1));
  process.exit(report.failures.length === 0 ? 0 : 1);
}
await writeFile(join(PROOF, "report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ boards: report.boards, checks: report.checks.length, failures: report.failures }, null, 1));
process.exit(report.failures.length === 0 ? 0 : 1);
