import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { TILE_BITMAP_MAGIC, writeTileBitmap, type TileBitmap, type TileBitmapCell } from "@tk-reawakened/core";
import { tilesetAllTilesLayout, tilesetSheetCellAt, tilesetSheetLayout, tilesetSheetMovePixels, tilesetSheetTransformPixels } from "../src/tileset-sheet.ts";
import { stampFromBitmap } from "../src/board-tools.ts";

test("legacy sheet layout uses drawn bitmap cells in visual rows and stable TST slots", () => {
  const layout = tilesetSheetLayout({
    width: 2,
    height: 2,
    cells: [
      { tile: "roof.tst1", r: 0, g: 0, b: 0 },
      { tile: "roof.tst2", r: 30, g: 20, b: 10 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "roof.tst3", r: 0, g: 0, b: 0 },
    ],
  }, "Tiles/roof.tst", 3);
  if (!layout.ok) throw new Error(layout.message);
  deepEqual(layout.value.cells, [
    { x: 0, y: 0, reference: "roof.tst1", tile: 0 },
    { x: 1, y: 0, reference: "roof.tst2", tile: 1 },
    { x: 0, y: 1, reference: "", tile: null },
    { x: 1, y: 1, reference: "roof.tst3", tile: 2 },
  ]);
  equal(tilesetSheetCellAt(layout.value, 1, 1), 2);
  equal(tilesetSheetCellAt(layout.value, 0, 1), null);
});

test("a persisted bitmap sheet ignores hidden padding while retaining its stable tile references", () => {
  const cell = (tile: string): TileBitmapCell => ({ tile, r: 0, g: 0, b: 0 });
  const model: TileBitmap = {
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 2,
    height: 2,
    // Tile bitmap storage is x outer/y inner, including the hidden final row and column.
    cells: [cell("roof.tst1"), cell("roof.tst3"), cell("padding.tst1"), cell("roof.tst2"), cell(""), cell("padding.tst2"), cell("padding.tst3"), cell("padding.tst4"), cell("padding.tst5")],
    residue: new Uint8Array([0xde, 0xad]),
  };
  const written = writeTileBitmap(model);
  ok(written.ok);
  const stamp = stampFromBitmap(written.value, "Bitmap/roof.tbm", "roof");
  ok(stamp.ok);
  const layout = tilesetSheetLayout({
    width: stamp.value.width,
    height: stamp.value.height,
    cells: stamp.value.cells.map((tile, index) => ({ tile, r: stamp.value.tints[index]?.r ?? 0, g: stamp.value.tints[index]?.g ?? 0, b: stamp.value.tints[index]?.b ?? 0 })),
  }, "Tiles/roof.tst", 3);
  if (!layout.ok) throw new Error(layout.message);
  deepEqual(layout.value.cells, [
    { x: 0, y: 0, reference: "roof.tst1", tile: 0 },
    { x: 1, y: 0, reference: "roof.tst2", tile: 1 },
    { x: 0, y: 1, reference: "roof.tst3", tile: 2 },
    { x: 1, y: 1, reference: "", tile: null },
  ]);
});

test("sheet move and copy preserve cell selection while refusing aliased slots", () => {
  const layout = tilesetSheetLayout({
    width: 2,
    height: 1,
    cells: [
      { tile: "roof.tst1", r: 0, g: 0, b: 0 },
      { tile: "roof.tst2", r: 0, g: 0, b: 0 },
    ],
  }, "Tiles/roof.tst", 2);
  if (!layout.ok) throw new Error(layout.message);
  const tiles = [
    { width: 1, height: 1, pixels: [11, 22, 33, 255] },
    { width: 1, height: 1, pixels: [44, 55, 66, 255] },
  ] as const;
  const copied = tilesetSheetMovePixels(layout.value, tiles, { x0: 0, y0: 0, x1: 0, y1: 0 }, 1, 0, true);
  ok(copied.ok);
  deepEqual(copied.changes, [{ tile: 1, x: 0, y: 0, rgba: [11, 22, 33, 255] }]);
  const moved = tilesetSheetMovePixels(layout.value, tiles, { x0: 0, y0: 0, x1: 0, y1: 0 }, 1, 0, false);
  ok(moved.ok);
  deepEqual(moved.changes, [
    { tile: 1, x: 0, y: 0, rgba: [11, 22, 33, 255] },
    { tile: 0, x: 0, y: 0, rgba: [0, 0, 0, 0] },
  ]);
  const aliased = tilesetSheetLayout({
    width: 2,
    height: 1,
    cells: [
      { tile: "roof.tst1", r: 0, g: 0, b: 0 },
      { tile: "roof.tst1", r: 0, g: 0, b: 0 },
    ],
  }, "Tiles/roof.tst", 1);
  if (!aliased.ok) throw new Error(aliased.message);
  const rejected = tilesetSheetMovePixels(aliased.value, [tiles[0]!], { x0: 0, y0: 0, x1: 1, y1: 0 }, 1, 0, true);
  ok(!rejected.ok);
});

test("an overlapping move reads original slots and clears only the cells left behind", () => {
  const layout = tilesetSheetLayout({
    width: 3,
    height: 1,
    cells: ["roof.tst1", "roof.tst2", "roof.tst3"].map((tile) => ({ tile, r: 0, g: 0, b: 0 })),
  }, "Tiles/roof.tst", 3);
  ok(layout.ok);
  const tiles = [11, 22, 33].map((color) => ({ width: 1, height: 1, pixels: [color, 0, 0, 255] }));
  const moved = tilesetSheetMovePixels(layout.value, tiles, { x0: 0, y0: 0, x1: 1, y1: 0 }, 1, 0, false);
  ok(moved.ok);
  deepEqual(moved.changes, [
    { tile: 1, x: 0, y: 0, rgba: [11, 0, 0, 255] },
    { tile: 2, x: 0, y: 0, rgba: [22, 0, 0, 255] },
    { tile: 0, x: 0, y: 0, rgba: [0, 0, 0, 0] },
  ]);
});

test("selection operations refuse writes through slots outside their footprint", () => {
  const layout = tilesetSheetLayout({
    width: 3,
    height: 1,
    cells: ["roof.tst1", "roof.tst2", "roof.tst1"].map((tile) => ({ tile, r: 0, g: 0, b: 0 })),
  }, "Tiles/roof.tst", 2);
  ok(layout.ok);
  const tiles = [11, 44].map((color) => ({ width: 1, height: 1, pixels: [color, 0, 0, 255] }));
  const first = { x0: 0, y0: 0, x1: 0, y1: 0 };
  const second = { x0: 1, y0: 0, x1: 1, y1: 0 };
  ok(!tilesetSheetMovePixels(layout.value, tiles, first, 1, 0, false).ok);
  ok(tilesetSheetMovePixels(layout.value, tiles, first, 1, 0, true).ok, "copy reads a shared slot without writing to it");
  ok(!tilesetSheetMovePixels(layout.value, tiles, second, -1, 0, true).ok);
  ok(!tilesetSheetTransformPixels(layout.value, tiles, { ...first, x1: 1 }, "mirror-horizontal").ok);
});

test("sheet mirror reverses asymmetric neighboring cells and local pixels without changing slot identities", () => {
  const layout = tilesetSheetLayout({
    width: 2,
    height: 1,
    cells: [
      { tile: "roof.tst1", r: 0, g: 0, b: 0 },
      { tile: "roof.tst2", r: 0, g: 0, b: 0 },
    ],
  }, "Tiles/roof.tst", 2);
  if (!layout.ok) throw new Error(layout.message);
  const tiles = [
    { width: 2, height: 2, pixels: [255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    { width: 2, height: 2, pixels: [0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0] },
  ] as const;
  const mirrored = tilesetSheetTransformPixels(layout.value, tiles, { x0: 0, y0: 0, x1: 1, y1: 0 }, "mirror-horizontal");
  ok(mirrored.ok);
  deepEqual(mirrored.changes, [
    { tile: 0, x: 0, y: 0, rgba: [0, 0, 255, 255] },
    { tile: 1, x: 1, y: 0, rgba: [255, 0, 0, 255] },
  ]);
});

test("sheet layout refuses foreign, missing, and incomplete bitmap references", () => {
  const incomplete = tilesetSheetLayout({ width: 2, height: 1, cells: [{ tile: "roof.tst1", r: 0, g: 0, b: 0 }] }, "Tiles/roof.tst", 1);
  ok(!incomplete.ok);
  const foreign = tilesetSheetLayout({ width: 1, height: 1, cells: [{ tile: "wall.tst1", r: 0, g: 0, b: 0 }] }, "Tiles/roof.tst", 1);
  ok(!foreign.ok);
  const missing = tilesetSheetLayout({ width: 1, height: 1, cells: [{ tile: "roof.tst2", r: 0, g: 0, b: 0 }] }, "Tiles/roof.tst", 1);
  ok(!missing.ok);
});

test("a sheet reference selects the game's exact tileset, not a matching basename in a different subfolder", () => {
  const project = { projectFolder: "Game/Village" };
  const path = "Game/Village/Tiles/north/roof.tst";
  const layout = (tile: string) => tilesetSheetLayout({ width: 1, height: 1, cells: [{ tile, r: 0, g: 0, b: 0 }] }, path, 1, project);
  ok(layout("NORTH\\ROOF.TST1").ok);
  ok(!layout("roof.tst1").ok);
});

test("every tileset has a sheet without a saved layout, in slot order with blanks after the last tile", () => {
  const ten = tilesetAllTilesLayout(10, "roof.tst");
  deepEqual([ten.width, ten.height], [8, 2]);
  equal(tilesetSheetCellAt(ten, 1, 1), 9);
  equal(ten.cells[9]?.reference, "roof.tst10");
  equal(tilesetSheetCellAt(ten, 2, 1), null);
  deepEqual([tilesetAllTilesLayout(3, "a.tst").width, tilesetAllTilesLayout(64, "a.tst").width, tilesetAllTilesLayout(65, "a.tst").width], [3, 8, 16]);
  deepEqual([tilesetAllTilesLayout(0, "a.tst").width, tilesetAllTilesLayout(0, "a.tst").height], [1, 1]);
});
