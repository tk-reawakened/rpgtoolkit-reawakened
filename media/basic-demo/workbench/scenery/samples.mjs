// The sample boards a creator builds from the released packs alone. Each board is compiled
// through the project's real scene build; doors are real triggers running real programs.
import { createHash } from "node:crypto";

const TILES = "Tiles/library/scenery";
const PACKS = "Bitmap/library/packs";
const OUTDOOR = `${TILES}/terrain-outdoor`;
const CAVE = `${TILES}/terrain-cave`;
const INTERIOR = `${TILES}/terrain-interior`;

export const BOARDS = {
  "woodland-route": { width: 36, height: 24, base: ["grass"], wall: null, regions: [
    { terrain: ["paving-on-grass"], shape: (x, y) => false },
  ] },
};

// ---------------------------------------------------------------- helpers
export function paletteEntry(tile) { return { tile: `${tile}.tkrtle` }; }
export function runs(cells, width, height) {
  const out = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const index = cells[y * width + x];
    const last = out[out.length - 1];
    if (last && last[1] === index) last[0] += 1; else out.push([1, index]);
  }
  return out;
}
export function spans(predicate, width, height) {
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
export function hashPick(seed, x, y, count) {
  const digest = createHash("sha256").update(`${seed}:${x}:${y}`).digest();
  return digest[0] % count;
}

// A board: cells are tile ids (palette entries are built from them), regions are tilesets.
export function board({ width, height, base, regions = [], placements = [], triggers = [], name, palette, start }) {
  const cells = new Array(width * height).fill(null);
  const entries = [{}];
  const index = new Map();
  const entryFor = (tile) => {
    if (!index.has(tile)) { index.set(tile, entries.length); entries.push({ tile: `${tile}.tkrtle` }); }
    return index.get(tile);
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const id = base(x, y);
    cells[y * width + x] = entryFor(id);
  }
  const paletteOnly = palette ? palette.map((tile) => entryFor(tile)) : undefined;
  return {
    scene: {
      contract: "scene", version: "1.0.0-pre.2", name, projection: "2d",
      size: { width, height },
      floors: [{ id: "ground", tiles: runs(cells, width, height) }],
      tilePalette: entries,
      ...(regions.length ? { terrainRegions: regions } : {}),
      ...(placements.length ? { placedPacks: placements } : {}),
      ...(triggers.length ? { triggers } : {}),
      start: start ?? { x: 32, y: 32, floor: "ground" },
    },
    unusedPalette: paletteOnly,
  };
}
