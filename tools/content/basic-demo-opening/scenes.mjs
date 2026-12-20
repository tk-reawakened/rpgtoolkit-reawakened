// Deterministic scene composer for all six BASIC DEMO boards and two battle backdrops,
// assembled from verified CC0 library tiles, buildings, furniture, nature, and street props.

import { createEmptyBoard, writeBoard } from "@tk-reawakened/core";
import { Canvas, encodePng, hash01, mod, rgb, shade } from "./canvas.mjs";
import { CELL, paintOutdoorGrid, paintTileCell, sliceBoardsToTileset, stampAsset } from "./compose.mjs";
import { unwrap } from "./fs-safe.mjs";

export const PLAYER_START = { x: 320, y: 400 };
export const MUM_POSITION = { x: 160, y: 288 };

const rectPoly = (left, top, right, bottom) => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];

const vectorEntry = (label, points, type, attributes = 0) => ({
  points: points.map(({ x, y }) => ({ x, y })),
  attributes,
  closed: -1,
  layer: 1,
  type,
  handle: label,
});

const triggerEntry = (handle, program, left, top, right, bottom) => ({
  program,
  graphic: "",
  initialVar: "",
  initialValue: "",
  finalVar: "",
  finalValue: "",
  activate: 0,
  activationType: 0,
  repeatDistance: 0,
  layer: 1,
  points: rectPoly(left, top, right, bottom),
  closed: -1,
  handle,
});

const spriteEntry = (itemFile, x, y, activationPrg = "") => ({
  itemFile,
  activationPrg,
  multitaskPrg: "",
  initialVar: "",
  initialValue: "",
  finalVar: "",
  finalValue: "",
  loadingVar: "",
  loadingValue: "",
  activate: 0,
  activationType: 1,
  x,
  y,
  layer: 1,
  reserved: -1,
});

function buildBoard({
  cols,
  rows,
  tilesetName,
  grid,
  solids,
  unders,
  triggers,
  sprites,
  music,
  enterPrg,
  start,
}) {
  const base = createEmptyBoard();
  const cells = cols * rows;
  const matrix = [...grid, ...new Array(cells).fill(0)];
  const runs = [];
  for (let startIdx = 0; startIdx < matrix.length;) {
    let endIdx = startIdx + 1;
    while (endIdx < matrix.length && matrix[endIdx] === matrix[startIdx]) endIdx += 1;
    runs.push({ lutIndex: matrix[startIdx], count: endIdx - startIdx, marker: endIdx - startIdx > 1 });
    startIdx = endIdx;
  }
  const maxTile = Math.max(0, ...grid);
  const lut = [""];
  for (let index = 1; index <= maxTile; index += 1) lut.push(`${tilesetName}${index}`);

  return unwrap(writeBoard({
    ...base,
    sizeX: cols,
    sizeY: rows,
    sizeL: 2,
    coordType: 0,
    lut,
    tileMatrix: matrix,
    tileRuns: runs,
    layerTitles: ["", "", ""],
    vectors: [
      ...solids.map(([label, points]) => vectorEntry(label, points, 1, 0)),
      ...unders.map(([label, points, attrs]) => vectorEntry(label, points, 2, attrs ?? 4)),
    ],
    programs: triggers,
    sprites,
    properties: {
      ...base.properties,
      backgroundMusic: music,
      enterPrg,
      allowBattles: 0,
      disableSaving: 0,
      start: { x: start.x, y: start.y, layer: 1 },
    },
  }), `board ${enterPrg}`);
}

const WALL_PALETTE = {
  ceiling: rgb("#3a2a38"),
  crown: rgb("#8c6052"),
  crownDark: rgb("#5c3c34"),
  plaster: rgb("#ead9c2"),
  stripe: rgb("#f1e3cf"),
  rail: rgb("#c4967a"),
  panel: rgb("#5a9a98"),
  panelLight: rgb("#78b4ae"),
  panelDark: rgb("#3e7474"),
  skirting: rgb("#6e483a"),
  trim: rgb("#5c3e34"),
  matTeal: rgb("#3fa0a0"),
  matDark: rgb("#2a7078"),
  matLight: rgb("#7cd0c4"),
  slatePlaster: rgb("#dce0e6"),
  slateStripe: rgb("#e6eaf0"),
  slatePanel: rgb("#586882"),
  slateDark: rgb("#3e4c62"),
  slateLight: rgb("#7486a2"),
};

/** Paint an interior room's perimeter walls + top panelling + tiled floor (with optional south doorway gap). */
function paintInteriorShell(canvas, floorTiles, opts = {}) {
  const w = canvas.width;
  const h = canvas.height;
  const cols = w / CELL;
  const rows = h / CELL;
  for (let ty = 0; ty < rows; ty += 1) {
    for (let tx = 0; tx < cols; tx += 1) {
      const tile = floorTiles[(tx + ty) % floorTiles.length];
      paintTileCell(canvas, tile, tx, ty);
    }
  }
  const plaster = opts.cool ? WALL_PALETTE.slatePlaster : WALL_PALETTE.plaster;
  const stripe = opts.cool ? WALL_PALETTE.slateStripe : WALL_PALETTE.stripe;
  const panel = opts.cool ? WALL_PALETTE.slatePanel : WALL_PALETTE.panel;
  const panelLight = opts.cool ? WALL_PALETTE.slateLight : WALL_PALETTE.panelLight;
  const panelDark = opts.cool ? WALL_PALETTE.slateDark : WALL_PALETTE.panelDark;

  // Row 0: ceiling & crown
  canvas.rect(0, 0, w, 32, WALL_PALETTE.ceiling);
  canvas.rect(0, 22, w, 4, WALL_PALETTE.crown);
  canvas.rect(0, 26, w, 6, WALL_PALETTE.crownDark);
  // Row 1: papered upper wall
  canvas.paint(0, 32, w, 32, (x, y) => {
    const noise = hash01(mod(x, 32), mod(y, 32), 9) > 0.93 ? -5 : 0;
    return shade(mod(x, 32) < 2 || (mod(x, 32) >= 16 && mod(x, 32) < 18) ? stripe : plaster, noise);
  });
  // Row 2: rail, wainscoting & skirting
  canvas.rect(0, 64, w, 4, WALL_PALETTE.rail);
  canvas.rect(0, 68, w, 20, panel);
  for (let col = 1; col < cols - 1; col += 1) {
    const x = col * CELL;
    canvas.frame(x + 4, 71, 24, 14, panelDark);
    canvas.rect(x + 5, 72, 22, 2, panelLight);
  }
  canvas.rect(0, 88, w, 8, WALL_PALETTE.skirting);
  canvas.rect(0, 95, w, 1, WALL_PALETTE.trim);

  // Side walls
  canvas.rect(0, 0, 26, h, WALL_PALETTE.ceiling);
  canvas.rect(26, 22, 6, h - 22, WALL_PALETTE.crownDark);
  canvas.rect(w - 26, 0, 26, h, WALL_PALETTE.ceiling);
  canvas.rect(w - 32, 22, 6, h - 22, WALL_PALETTE.crownDark);

  // South wall with centered 64px doorway opening (x: 288..352)
  const doorLeft = Math.floor(w / 2) - CELL;
  const doorRight = doorLeft + 2 * CELL;
  canvas.rect(0, h - 32, doorLeft, 32, WALL_PALETTE.ceiling);
  canvas.rect(0, h - 32, doorLeft, 6, WALL_PALETTE.skirting);
  canvas.rect(doorRight, h - 32, w - doorRight, 32, WALL_PALETTE.ceiling);
  canvas.rect(doorRight, h - 32, w - doorRight, 6, WALL_PALETTE.skirting);
  return { doorLeft, doorRight };
}

function addInteriorWallSolids(solids, w, h, doorLeft, doorRight) {
  solids.push(
    ["North wall", rectPoly(0, 0, w, 98)],
    ["West wall", rectPoly(0, 0, 32, h)],
    ["East wall", rectPoly(w - 32, 0, w, h)],
    ["South wall west", rectPoly(0, h - 32, doorLeft, h)],
    ["South wall east", rectPoly(doorRight, h - 32, w, h)],
  );
}

function drawYogaMat(canvas, cx, cy) {
  const left = cx - 26;
  const top = cy - 16;
  canvas.rect(left, top, 52, 20, WALL_PALETTE.matDark);
  canvas.rect(left + 2, top + 2, 48, 16, WALL_PALETTE.matTeal);
  canvas.rect(left + 4, top + 3, 44, 3, WALL_PALETTE.matLight);
}

function stampAtCell(canvas, packData, assetId, cellX, cellY, solidsOut = null, undersOut = null) {
  const asset = packData.assetsById.get(assetId);
  if (!asset) throw new Error(`unknown asset "${assetId}" in ${packData.packId}`);
  return stampAsset(canvas, packData, assetId, cellX * CELL + asset.anchor.x, cellY * CELL + asset.anchor.y, solidsOut, undersOut);
}

function buildHomeCanvas(reader, furniture) {
  const w = 640;
  const h = 480;
  const canvas = new Canvas(w, h);
  const wood = [reader.loadTileRect("interiors", "Tiles/library/scenery/terrain-interior/wood-floor-1.tkrtle")];
  const { doorLeft, doorRight } = paintInteriorShell(canvas, wood);
  const solids = [];
  const unders = [];
  addInteriorWallSolids(solids, w, h, doorLeft, doorRight);

  // Rug and yoga mat under Mum (non-solid); keep (128..360, 240..424) obstacle-free for opening test walk.
  stampAsset(canvas, furniture, "rug-round-woven", 160, 304, solids, unders);
  drawYogaMat(canvas, MUM_POSITION.x, MUM_POSITION.y);

  // Wall clock & furnishings aligned to 32-px tile boundaries where possible, clear of the walk corridor.
  // North-wall furniture stays flush against the solid wall so no type-2 under-vector promotes floor over Rowan (#4606).
  stampAtCell(canvas, furniture, "clock-wall-round", 5, 1, solids, null);
  stampAtCell(canvas, furniture, "plant-monstera", 1, 3, solids, null);
  stampAtCell(canvas, furniture, "sofa-teal", 8, 3, solids, null);
  stampAtCell(canvas, furniture, "table-coffee", 8, 5, solids, null);
  stampAtCell(canvas, furniture, "bookcase-low", 12, 2, solids, null);
  stampAtCell(canvas, furniture, "counter-kitchen-sink", 14, 2, solids, null);
  stampAtCell(canvas, furniture, "fridge-green", 17, 2, solids, null);
  stampAtCell(canvas, furniture, "mat-door", 9, 13, solids, null);

  const triggers = [
    triggerEntry("door-home-to-town", "door-home-to-town.prg", doorLeft, h - 32, doorRight, h),
  ];
  const sprites = [spriteEntry("mum.itm", MUM_POSITION.x, MUM_POSITION.y)];
  return { canvas, solids, unders, triggers, sprites };
}

function buildShopCanvas(reader, furniture) {
  const w = 640;
  const h = 480;
  const canvas = new Canvas(w, h);
  const tile = [reader.loadTileRect("interiors", "Tiles/library/scenery/terrain-interior/tile-floor-1.tkrtle")];
  const { doorLeft, doorRight } = paintInteriorShell(canvas, tile, { cool: true });
  const solids = [];
  const unders = [];
  addInteriorWallSolids(solids, w, h, doorLeft, doorRight);

  stampAtCell(canvas, furniture, "clock-wall-round", 9, 1, solids, unders);
  stampAtCell(canvas, furniture, "shelf-potions", 2, 2, solids, unders);
  stampAtCell(canvas, furniture, "shelf-goods", 5, 2, solids, unders);
  stampAtCell(canvas, furniture, "counter-register", 8, 4, solids, unders);
  stampAtCell(canvas, furniture, "cooler-drinks", 14, 2, solids, unders);
  stampAtCell(canvas, furniture, "boxes-stock", 16, 3, solids, unders);
  stampAtCell(canvas, furniture, "baskets-stack", 2, 9, solids, unders);
  stampAtCell(canvas, furniture, "rack-postcards", 16, 9, solids, unders);
  stampAtCell(canvas, furniture, "plant-monstera", 1, 5, solids, unders);
  stampAtCell(canvas, furniture, "mat-door", 9, 13, solids, unders);

  const triggers = [
    triggerEntry("door-shop-to-town", "door-shop-to-town.prg", doorLeft, h - 32, doorRight, h),
  ];
  const sprites = [spriteEntry("shopkeeper.itm", 304, 255)];
  return { canvas, solids, unders, triggers, sprites };
}

function buildClubhouseCanvas(reader, furniture) {
  const w = 640;
  const h = 480;
  const canvas = new Canvas(w, h);
  const wood = [reader.loadTileRect("interiors", "Tiles/library/scenery/terrain-interior/wood-floor-1.tkrtle")];
  const { doorLeft, doorRight } = paintInteriorShell(canvas, wood, { cool: true });
  const solids = [];
  const unders = [];
  addInteriorWallSolids(solids, w, h, doorLeft, doorRight);

  stampAtCell(canvas, furniture, "rug-round-woven", 9, 6, solids, unders);
  stampAtCell(canvas, furniture, "fireplace-stone", 8, 2, solids, unders);
  stampAtCell(canvas, furniture, "bookshelf-tall", 2, 2, solids, unders);
  stampAtCell(canvas, furniture, "bookshelf-tall", 16, 2, solids, unders);
  stampAtCell(canvas, furniture, "table-cloth-candle", 3, 8, solids, unders);
  stampAtCell(canvas, furniture, "chair-high-back", 2, 8, solids, unders);
  stampAtCell(canvas, furniture, "crates-sack", 16, 7, solids, unders);
  stampAtCell(canvas, furniture, "barrel-iron-hooped", 14, 10, solids, unders);
  stampAtCell(canvas, furniture, "mat-door", 9, 13, solids, unders);

  const triggers = [
    triggerEntry("door-clubhouse-to-woodland", "door-clubhouse-to-woodland.prg", doorLeft, h - 32, doorRight, h),
  ];
  const sprites = [spriteEntry("darren-npc.itm", 304, 255)];
  return { canvas, solids, unders, triggers, sprites };
}

function buildDisplayRoomCanvas(reader, furniture) {
  const w = 640;
  const h = 480;
  const canvas = new Canvas(w, h);
  const tile = [reader.loadTileRect("interiors", "Tiles/library/scenery/terrain-interior/tile-floor-1.tkrtle")];
  const { doorLeft, doorRight } = paintInteriorShell(canvas, tile, { cool: true });
  const solids = [];
  const unders = [];
  addInteriorWallSolids(solids, w, h, doorLeft, doorRight);

  stampAtCell(canvas, furniture, "rug-round-woven", 9, 6, solids, unders);
  stampAtCell(canvas, furniture, "clock-wall-round", 9, 1, solids, unders);
  stampAtCell(canvas, furniture, "case-display", 8, 4, solids, unders);
  stampAtCell(canvas, furniture, "plant-monstera", 2, 3, solids, unders);
  stampAtCell(canvas, furniture, "plant-monstera", 16, 3, solids, unders);
  stampAtCell(canvas, furniture, "bench-plank", 3, 10, solids, unders);
  stampAtCell(canvas, furniture, "bench-plank", 14, 10, solids, unders);
  stampAtCell(canvas, furniture, "mat-door", 9, 13, solids, unders);

  const triggers = [
    triggerEntry("door-display-to-town", "door-display-to-town.prg", doorLeft, h - 32, doorRight, h),
  ];
  const sprites = [spriteEntry("display-case.itm", 304, 255)];
  return { canvas, solids, unders, triggers, sprites };
}

function buildTownCanvas(reader, buildings, nature, props) {
  const cols = 28;
  const rows = 20;
  const w = cols * CELL;
  const h = rows * CELL;
  const canvas = new Canvas(w, h);

  const grid = Array.from({ length: rows }, () => Array(cols).fill("grass"));
  // Civic plaza paving in front of buildings (rows 9..13, cols 4..23)
  for (let y = 9; y <= 13; y += 1) for (let x = 4; x <= 23; x += 1) grid[y][x] = "paving";
  // Dirt path east out to woodland (rows 10..12, cols 24..27)
  for (let y = 10; y <= 12; y += 1) for (let x = 24; x <= 27; x += 1) grid[y][x] = "dirt";
  // Southern town road (rows 16..17)
  for (let y = 16; y <= 17; y += 1) for (let x = 0; x < cols; x += 1) grid[y][x] = "asphalt";
  paintOutdoorGrid(canvas, grid, reader, 17);

  const solids = [
    ["North boundary", rectPoly(0, 0, w, 64)],
    ["West boundary", rectPoly(0, 0, 24, h)],
    ["South boundary", rectPoly(0, h - 32, w, h)],
    ["East upper boundary", rectPoly(w - 24, 0, w, 320)],
    ["East lower boundary", rectPoly(w - 24, 416, w, h)],
  ];
  const unders = [];

  // Three town buildings along the plaza, 32-px cell aligned so outer edges do not split tiles
  const houseAsset = stampAtCell(canvas, buildings, "slate-porch-house", 0, 3, solids, unders);
  const housePos = { x: houseAsset.anchor.x, y: 3 * CELL + houseAsset.anchor.y };
  const shopAsset = stampAtCell(canvas, buildings, "awning-cafe", 10, 4, solids, unders);
  const shopPos = { x: 10 * CELL + shopAsset.anchor.x, y: 4 * CELL + shopAsset.anchor.y };
  const schoolAsset = stampAtCell(canvas, buildings, "crested-civic-entrance", 19, 2, solids, unders);
  const schoolPos = { x: 19 * CELL + schoolAsset.anchor.x, y: 2 * CELL + schoolAsset.anchor.y };

  // Town props & greenery aligned to 32-px tile cells to maximize tile deduplication
  stampAtCell(canvas, props, "noticeboard", 9, 7, solids, unders);
  stampAtCell(canvas, props, "bicycle-rack", 16, 7, solids, unders);
  stampAtCell(canvas, props, "flower-planter", 3, 8, solids, unders);
  stampAtCell(canvas, props, "cafe-table", 14, 12, solids, unders);
  stampAtCell(canvas, nature, "autumn-oak", 0, 2, solids, unders);
  stampAtCell(canvas, nature, "birch", 24, 2, solids, unders);
  stampAtCell(canvas, nature, "pine", 24, 12, solids, unders);
  stampAtCell(canvas, nature, "blossom-shrub", 1, 13, solids, unders);
  stampAtCell(canvas, nature, "daisies", 8, 14, solids, unders);
  stampAtCell(canvas, nature, "poppies", 19, 14, solids, unders);

  const entranceTrigger = (handle, prg, assetId, pos) => {
    const pts = buildings.assetPack.metadata.entrances[assetId];
    const xs = pts.map(([px]) => pos.x + px);
    const ys = pts.map(([, py]) => pos.y + py);
    return triggerEntry(handle, prg, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  };

  const triggers = [
    entranceTrigger("door-town-to-home", "door-town-to-home.prg", "slate-porch-house", housePos),
    entranceTrigger("door-town-to-shop", "door-town-to-shop.prg", "awning-cafe", shopPos),
    entranceTrigger("door-town-to-display", "door-town-to-display.prg", "crested-civic-entrance", schoolPos),
    triggerEntry("door-town-to-woodland", "door-town-to-woodland.prg", w - 32, 320, w, 416),
  ];

  const sprites = [
    spriteEntry("destiny.itm", 688, 383),
    spriteEntry("villager.itm", 304, 383),
  ];
  return { canvas, solids, unders, triggers, sprites };
}

function buildWoodlandCanvas(reader, buildings, nature) {
  const cols = 30;
  const rows = 20;
  const w = cols * CELL;
  const h = rows * CELL;
  const canvas = new Canvas(w, h);

  const grid = Array.from({ length: rows }, () => Array(cols).fill("grass"));
  // Main dirt trail west-to-east (rows 10..12, cols 0..27)
  for (let y = 10; y <= 12; y += 1) for (let x = 0; x <= 27; x += 1) grid[y][x] = "dirt";
  // North side-path alcove for the Pendant chest (rows 4..9, cols 13..15)
  for (let y = 4; y <= 9; y += 1) for (let x = 13; x <= 15; x += 1) grid[y][x] = "dirt";
  // South herb pocket (rows 13..15, cols 16..18)
  for (let y = 13; y <= 15; y += 1) for (let x = 16; x <= 18; x += 1) grid[y][x] = "dirt";
  paintOutdoorGrid(canvas, grid, reader, 41);

  const solids = [
    ["North forest edge", rectPoly(0, 0, w, 64)],
    ["South forest edge", rectPoly(0, h - 32, w, h)],
    ["East boundary", rectPoly(w - 24, 0, w, h)],
    ["West upper edge", rectPoly(0, 0, 24, 320)],
    ["West lower edge", rectPoly(0, 416, 24, h)],
  ];
  const unders = [];

  // Woodland trees & boulders aligned to 32-px tile cells so repeated trees share tiles cleanly
  stampAtCell(canvas, nature, "pine", 1, 2, solids, unders);
  stampAtCell(canvas, nature, "birch", 6, 2, solids, unders);
  stampAtCell(canvas, nature, "autumn-oak", 9, 2, solids, unders);
  stampAtCell(canvas, nature, "pine", 17, 2, solids, unders);
  stampAtCell(canvas, nature, "pine", 22, 2, solids, unders);

  stampAtCell(canvas, nature, "autumn-oak", 1, 14, solids, unders);
  stampAtCell(canvas, nature, "pine", 7, 13, solids, unders);
  stampAtCell(canvas, nature, "birch", 12, 13, solids, unders);
  stampAtCell(canvas, nature, "pine", 20, 13, solids, unders);
  stampAtCell(canvas, nature, "autumn-oak", 25, 14, solids, unders);

  stampAtCell(canvas, nature, "boulder", 2, 7, solids, unders);
  stampAtCell(canvas, nature, "cairn", 12, 7, solids, unders);
  stampAtCell(canvas, nature, "berry-bush", 16, 7, solids, unders);
  stampAtCell(canvas, nature, "blossom-shrub", 19, 8, solids, unders);
  stampAtCell(canvas, nature, "fern-clump", 5, 13, solids, unders);
  stampAtCell(canvas, nature, "daisies", 10, 13, solids, unders);
  stampAtCell(canvas, nature, "lavender", 19, 13, solids, unders);
  stampAtCell(canvas, nature, "poppies", 23, 13, solids, unders);

  // Woodland shelter by Pip and Rival Clubhouse at the east clearing
  stampAsset(canvas, buildings, "woodland-shelter", 416, 304, solids, unders);
  const clubhousePos = { x: 832, y: 336 };
  stampAsset(canvas, buildings, "clubhouse", clubhousePos.x, clubhousePos.y, solids, unders);

  const pts = buildings.assetPack.metadata.entrances["clubhouse"];
  const xs = pts.map(([px]) => clubhousePos.x + px);
  const ys = pts.map(([, py]) => clubhousePos.y + py);

  const triggers = [
    triggerEntry("door-woodland-to-town", "door-woodland-to-town.prg", 0, 320, 32, 416),
    triggerEntry("door-woodland-to-clubhouse", "door-woodland-to-clubhouse.prg", Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)),
  ];

  const sprites = [
    spriteEntry("herb-moonleaf-pickup.itm", 144, 287),
    spriteEntry("slime-patrol.itm", 240, 351),
    spriteEntry("pip-npc.itm", 400, 351),
    spriteEntry("pendant-chest.itm", 464, 159),
    spriteEntry("herb-redcap-pickup.itm", 560, 479),
    spriteEntry("woodland-ambush.itm", 688, 351),
    spriteEntry("herb-sunbell-pickup.itm", 720, 287),
  ];
  return { canvas, solids, unders, triggers, sprites };
}

function buildWoodlandBackdrop(reader, nature) {
  const cols = 20;
  const rows = 15;
  const canvas = new Canvas(cols * CELL, rows * CELL);
  const grid = Array.from({ length: rows }, (_, y) =>
    Array.from({ length: cols }, () => (y >= 8 && y <= 10 ? "dirt" : "grass")),
  );
  paintOutdoorGrid(canvas, grid, reader, 91);
  stampAsset(canvas, nature, "pine", 96, 224);
  stampAsset(canvas, nature, "autumn-oak", 320, 192);
  stampAsset(canvas, nature, "birch", 544, 216);
  stampAsset(canvas, nature, "blossom-shrub", 208, 256);
  stampAsset(canvas, nature, "fern-clump", 448, 260);
  return encodePng(canvas);
}

function buildClubhouseBackdrop(reader, furniture) {
  const w = 640;
  const h = 480;
  const canvas = new Canvas(w, h);
  const wood = [1, 2, 3].map((i) => reader.loadTileRect("interiors", `Tiles/library/scenery/terrain-interior/wood-floor-${i}.tkrtle`));
  paintInteriorShell(canvas, wood, { cool: true });
  stampAsset(canvas, furniture, "fireplace-stone", 320, 152);
  stampAsset(canvas, furniture, "bookshelf-tall", 112, 156);
  stampAsset(canvas, furniture, "bookshelf-tall", 528, 156);
  stampAsset(canvas, furniture, "rug-round-woven", 320, 312);
  return encodePng(canvas);
}

/** Compose all 6 boards, their deduplicated tilesets, and both battle backdrops. */
export function buildAllScenes(reader) {
  const furniture = reader.loadPack("interiors", "Bitmap/library/packs/scenery-furniture.tkrpack");
  const buildings = reader.loadPack("buildings", "Bitmap/library/packs/scenery-buildings.tkrpack");
  const nature = reader.loadPack("nature-plants", "Bitmap/library/packs/scenery-nature.tkrpack");
  const props = reader.loadPack("world-props-additions", "Bitmap/library/packs/world-props-additions.tkrpack");

  const home = buildHomeCanvas(reader, furniture);
  const shop = buildShopCanvas(reader, furniture);
  const clubhouse = buildClubhouseCanvas(reader, furniture);
  const displayRoom = buildDisplayRoomCanvas(reader, furniture);
  const town = buildTownCanvas(reader, buildings, nature, props);
  const woodland = buildWoodlandCanvas(reader, buildings, nature);

  const homeTiles = sliceBoardsToTileset([{ name: "home", canvas: home.canvas }]);
  const interiorTiles = sliceBoardsToTileset([
    { name: "shop", canvas: shop.canvas },
    { name: "clubhouse", canvas: clubhouse.canvas },
    { name: "displayRoom", canvas: displayRoom.canvas },
  ]);
  const exteriorTiles = sliceBoardsToTileset([
    { name: "town", canvas: town.canvas },
    { name: "woodland", canvas: woodland.canvas },
  ]);

  const files = new Map();
  files.set("Tiles/home-interior.tst", homeTiles.bytes);
  files.set("Tiles/demo-interiors.tst", interiorTiles.bytes);
  files.set("Tiles/demo-exteriors.tst", exteriorTiles.bytes);

  files.set("Boards/home.brd", buildBoard({
    cols: 20, rows: 15, tilesetName: "home-interior.tst", grid: homeTiles.grids.get("home"),
    solids: home.solids, unders: home.unders, triggers: home.triggers, sprites: home.sprites,
    music: "music/home.mid", enterPrg: "home-enter.prg", start: PLAYER_START,
  }));
  files.set("Boards/shop.brd", buildBoard({
    cols: 20, rows: 15, tilesetName: "demo-interiors.tst", grid: interiorTiles.grids.get("shop"),
    solids: shop.solids, unders: shop.unders, triggers: shop.triggers, sprites: shop.sprites,
    music: "music/home.mid", enterPrg: "shop-enter.prg", start: { x: 304, y: 415 },
  }));
  files.set("Boards/clubhouse.brd", buildBoard({
    cols: 20, rows: 15, tilesetName: "demo-interiors.tst", grid: interiorTiles.grids.get("clubhouse"),
    solids: clubhouse.solids, unders: clubhouse.unders, triggers: clubhouse.triggers, sprites: clubhouse.sprites,
    music: "music/demo-clubhouse.mid", enterPrg: "clubhouse-enter.prg", start: { x: 304, y: 415 },
  }));
  files.set("Boards/display-room.brd", buildBoard({
    cols: 20, rows: 15, tilesetName: "demo-interiors.tst", grid: interiorTiles.grids.get("displayRoom"),
    solids: displayRoom.solids, unders: displayRoom.unders, triggers: displayRoom.triggers, sprites: displayRoom.sprites,
    music: "music/home.mid", enterPrg: "display-room-enter.prg", start: { x: 304, y: 415 },
  }));
  files.set("Boards/town.brd", buildBoard({
    cols: 28, rows: 20, tilesetName: "demo-exteriors.tst", grid: exteriorTiles.grids.get("town"),
    solids: town.solids, unders: town.unders, triggers: town.triggers, sprites: town.sprites,
    music: "music/demo-town.mid", enterPrg: "town-enter.prg", start: { x: 176, y: 319 },
  }));
  files.set("Boards/woodland.brd", buildBoard({
    cols: 30, rows: 20, tilesetName: "demo-exteriors.tst", grid: exteriorTiles.grids.get("woodland"),
    solids: woodland.solids, unders: woodland.unders, triggers: woodland.triggers, sprites: woodland.sprites,
    music: "music/demo-woodland.mid", enterPrg: "woodland-enter.prg", start: { x: 48, y: 351 },
  }));

  files.set("Bitmap/demo/battle-woodland.png", new Uint8Array(buildWoodlandBackdrop(reader, nature)));
  files.set("Bitmap/demo/battle-clubhouse.png", new Uint8Array(buildClubhouseBackdrop(reader, furniture)));
  return files;
}
