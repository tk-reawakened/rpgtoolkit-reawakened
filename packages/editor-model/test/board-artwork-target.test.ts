// Which artwork "Edit Tile Artwork" opens (story 13.24, first slice).
import { test } from "node:test";
import { deepEqual } from "node:assert/strict";
import { boardArtworkTarget } from "@tk-reawakened/editor-model";

// A 3×1 board: village.tst tile 2, nothing, an animated tile.
const board = { grid: { width: 3, height: 1 }, layers: 1, lut: ["", "village.tst2", "flow.tan", "iso.iso1"], tileMatrix: [1, 0, 2] };
const at = (x: number) => ({ x, y: 0 });
const select = (x0: number, x1: number, layer = 0) => ({ layer, rect: { x0, y0: 0, x1, y1: 0 } });

test("the cursor cell's tile is the artwork, with a tileset's tile number", () => {
  deepEqual(boardArtworkTarget(board, 0, at(0), null), { ok: true, file: "village.tst", tile: 2, label: "village.tst tile 2", focus: { x: 0, y: 0 } });
  deepEqual(boardArtworkTarget(board, 0, at(2), null), { ok: true, file: "flow.tan", tile: null, label: "flow.tan", focus: { x: 2, y: 0 } });
  deepEqual(boardArtworkTarget(board, 0, at(1), null), { ok: false, reason: "This cell has no tile" });
});

test("a selection of one tile and empty cells wins over the cursor; different tiles are refused", () => {
  deepEqual(boardArtworkTarget(board, 0, at(2), select(0, 1)), { ok: true, file: "village.tst", tile: 2, label: "village.tst tile 2", focus: { x: 0, y: 0 } });
  deepEqual(boardArtworkTarget(board, 0, at(0), select(0, 2)), { ok: false, reason: "The selected cells hold different tiles. Select cells that hold one tile" });
  deepEqual(boardArtworkTarget(board, 0, at(0), select(1, 1)), { ok: false, reason: "The selected cells have no tile" });
  // A selection on another layer says nothing about this one.
  deepEqual(boardArtworkTarget(board, 0, at(0), select(2, 2, 1)), { ok: true, file: "village.tst", tile: 2, label: "village.tst tile 2", focus: { x: 0, y: 0 } });
});

test("a sparse selection focuses the cell whose tile supplies the artwork", () => {
  const sparse = { grid: { width: 3, height: 2 }, layers: 1, lut: ["", "village.tst2"], tileMatrix: [0, 0, 0, 0, 1, 0] };
  deepEqual(
    boardArtworkTarget(sparse, 0, at(0), { layer: 0, rect: { x0: 0, y0: 0, x1: 2, y1: 1 } }),
    { ok: true, file: "village.tst", tile: 2, label: "village.tst tile 2", focus: { x: 1, y: 1 } },
  );
});

test("a tile with no editor is refused by name", () => {
  const iso = { ...board, tileMatrix: [3, 0, 0] };
  deepEqual(boardArtworkTarget(iso, 0, at(0), null), { ok: false, reason: "iso.iso1 has no artwork editor yet" });
});
