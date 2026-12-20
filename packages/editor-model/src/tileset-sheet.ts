import { foldPath } from "@tk-reawakened/core";
import { referencePath, type ProjectLayout } from "./reserved-folders.ts";
import { TILE_BITMAP_MAX_TILES } from "./tile-bitmap-document.ts";
import type { TileBitmapDocumentFields } from "./tile-bitmap-document.ts";
import { tileSourceOf } from "./board-tools.ts";
import type { TilesetArtTile, TilesetSheetPixelChange } from "./tileset-art-document.ts";
import { tilesetArtSourcePixelIndex, type TilesetArtTransform } from "./tileset-art-tools.ts";

/** One visible cell of a legacy `.tbm` sheet, addressed by its stable `.tstN` slot. */
export interface TilesetSheetCell {
  readonly x: number;
  readonly y: number;
  /** The exact legacy reference from the drawn `.tbm` cell; distinct cells may name the same slot. */
  readonly reference: string;
  /** Zero-based `.tst` slot, or `null` for a blank bitmap cell. */
  readonly tile: number | null;
}

/** The drawn `.tbm` cells only; its hidden padding is deliberately not part of sheet editing. */
export interface TilesetSheetLayout {
  readonly width: number;
  readonly height: number;
  readonly cells: readonly TilesetSheetCell[];
}

export type TilesetSheetLayoutResult =
  | { readonly ok: true; readonly value: TilesetSheetLayout }
  | { readonly ok: false; readonly message: string };

/** Inclusive rectangle of drawn sheet cells, not a durable native region. */
export interface TilesetSheetSelection {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export type TilesetSheetMoveResult =
  | { readonly ok: true; readonly changes: readonly TilesetSheetPixelChange[] }
  | { readonly ok: false; readonly message: string };


/**
 * Resolve a persisted legacy `.tbm` into sheet cells for one already-open `.tst`.
 * A bitmap can still be used as a board stamp when this refuses: sheet painting is
 * intentionally limited to cells that name the current tileset's stable slots.
 */
export function tilesetSheetLayout(
  bitmap: Pick<TileBitmapDocumentFields, "width" | "height" | "cells">,
  tilesetPath: string,
  tileCount: number,
  project: ProjectLayout = { projectFolder: "" },
): TilesetSheetLayoutResult {
  if (!Number.isInteger(tileCount) || tileCount < 0) return { ok: false, message: "The tileset has an invalid slot count." };
  if (!Number.isInteger(bitmap.width) || !Number.isInteger(bitmap.height) || bitmap.width < 1 || bitmap.height < 1) {
    return { ok: false, message: "The tile bitmap has no drawn cells." };
  }
  if (bitmap.width > TILE_BITMAP_MAX_TILES || bitmap.height > TILE_BITMAP_MAX_TILES) {
    return { ok: false, message: `A paintable legacy sheet is at most ${TILE_BITMAP_MAX_TILES} tiles wide or high.` };
  }
  if (bitmap.cells.length !== bitmap.width * bitmap.height) return { ok: false, message: "The tile bitmap's drawn cell layout is incomplete." };
  const currentPath = foldPath(tilesetPath);
  const cells: TilesetSheetCell[] = [];
  for (let y = 0; y < bitmap.height; y += 1) {
    for (let x = 0; x < bitmap.width; x += 1) {
      const reference = bitmap.cells[y * bitmap.width + x]!.tile;
      if (reference === "") {
        cells.push({ x, y, reference, tile: null });
        continue;
      }
      const source = tileSourceOf(reference);
      if (source === null || source.index === null || foldPath(referencePath(project, "tiles", source.file)) !== currentPath) {
        return { ok: false, message: `Cell ${x + 1}, ${y + 1} does not name a tile in ${tilesetPath}.` };
      }
      const tile = source.index - 1;
      if (tile < 0 || tile >= tileCount) return { ok: false, message: `Cell ${x + 1}, ${y + 1} names missing tile ${source.index}.` };
      cells.push({ x, y, reference, tile });
    }
  }
  return { ok: true, value: { width: bitmap.width, height: bitmap.height, cells } };
}

/** How many tiles an all-tiles sheet puts in a row: 8 while the set is small, then 16 so it does not become a ribbon. */
const ALL_TILES_COLUMNS = 8;
const ALL_TILES_WIDE_COLUMNS = 16;

/**
 * Every tile of a tileset in slot order, as a sheet that needs no saved `.tbm`. `file` is the tileset's board reference,
 * such as `grass.tst`. Cells after the last tile are blank.
 */
export function tilesetAllTilesLayout(tileCount: number, file: string): TilesetSheetLayout {
  const width = Math.max(1, Math.min(tileCount, tileCount > ALL_TILES_COLUMNS * ALL_TILES_COLUMNS ? ALL_TILES_WIDE_COLUMNS : ALL_TILES_COLUMNS));
  const height = Math.max(1, Math.ceil(tileCount / width));
  return {
    width,
    height,
    cells: Array.from({ length: width * height }, (_, index) => ({
      x: index % width,
      y: Math.floor(index / width),
      reference: index < tileCount ? `${file}${index + 1}` : "",
      tile: index < tileCount ? index : null,
    })),
  };
}

/** The complete cell at `(x, y)`, or `null` for an outside drawn location. */
export function tilesetSheetLayoutCellAt(layout: TilesetSheetLayout, x: number, y: number): TilesetSheetCell | null {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= layout.width || y >= layout.height) return null;
  return layout.cells[y * layout.width + x] ?? null;
}

/** The stable `.tst` slot at drawn sheet cell `(x, y)`, or `null` for blank/outside cells. */
export function tilesetSheetCellAt(layout: TilesetSheetLayout, x: number, y: number): number | null {
  return tilesetSheetLayoutCellAt(layout, x, y)?.tile ?? null;
}

function selectedSheetCells(layout: TilesetSheetLayout, selection: TilesetSheetSelection): TilesetSheetCell[] | string {
  if (![selection.x0, selection.y0, selection.x1, selection.y1].every(Number.isInteger)
    || selection.x0 < 0 || selection.y0 < 0 || selection.x1 < selection.x0 || selection.y1 < selection.y0
    || selection.x1 >= layout.width || selection.y1 >= layout.height) return "The selected sheet cells are outside the drawn bitmap.";
  const cells: TilesetSheetCell[] = [];
  for (let y = selection.y0; y <= selection.y1; y += 1) {
    for (let x = selection.x0; x <= selection.x1; x += 1) {
      const cell = tilesetSheetLayoutCellAt(layout, x, y);
      if (cell === null || cell.tile === null) return `Cell ${x + 1}, ${y + 1} is blank and cannot move or copy tile pixels.`;
      cells.push(cell);
    }
  }
  return cells;
}

function uniqueSlots(cells: readonly TilesetSheetCell[], noun: "source" | "destination"): string | null {
  const slots = new Set<number>();
  for (const cell of cells) {
    if (cell.tile === null) return `A ${noun} sheet cell is blank.`;
    if (slots.has(cell.tile)) return `The ${noun} selection names tile ${cell.tile + 1} more than once; move or copy is ambiguous.`;
    slots.add(cell.tile);
  }
  return null;
}

/** A selected edit cannot change a second occurrence outside its stated footprint. */
function hasOutsideAlias(layout: TilesetSheetLayout, destinations: readonly TilesetSheetCell[], cleared: readonly TilesetSheetCell[] = []): boolean {
  const writtenSlots = new Set<number>();
  const footprint = new Set<TilesetSheetCell>();
  for (const cells of [destinations, cleared]) {
    for (const cell of cells) {
      if (cell.tile !== null) writtenSlots.add(cell.tile);
      footprint.add(cell);
    }
  }
  return layout.cells.some((cell) => cell.tile !== null && writtenSlots.has(cell.tile) && !footprint.has(cell));
}

/**
 * Move or copy the pixels of a selected rectangle between existing `.tbm` cells.
 * The bitmap's references, tints, dimensions and hidden padding are never changed.
 * A move may overlap itself on the grid: reads come from the original pixels.
 * Different cell positions that name the same slot are still ambiguous.
 */
export function tilesetSheetMovePixels(
  layout: TilesetSheetLayout,
  tiles: readonly TilesetArtTile[],
  selection: TilesetSheetSelection,
  dx: number,
  dy: number,
  copy: boolean,
): TilesetSheetMoveResult {
  if (!Number.isInteger(dx) || !Number.isInteger(dy) || (dx === 0 && dy === 0)) {
    return { ok: false, message: "Enter a non-zero whole-cell move." };
  }
  const sources = selectedSheetCells(layout, selection);
  if (typeof sources === "string") return { ok: false, message: sources };
  const sourceProblem = uniqueSlots(sources, "source");
  if (sourceProblem !== null) return { ok: false, message: sourceProblem };
  const destinations: TilesetSheetCell[] = [];
  for (const source of sources) {
    const destination = tilesetSheetLayoutCellAt(layout, source.x + dx, source.y + dy);
    if (destination === null) return { ok: false, message: "The selected cells do not fit at that destination." };
    if (destination.tile === null) return { ok: false, message: `Destination cell ${destination.x + 1}, ${destination.y + 1} is blank and cannot receive tile pixels.` };
    destinations.push(destination);
  }
  const destinationProblem = uniqueSlots(destinations, "destination");
  if (destinationProblem !== null) return { ok: false, message: destinationProblem };
  const sourceBySlot = new Map(sources.map((cell) => [cell.tile, cell]));
  for (const cell of destinations) {
    const original = sourceBySlot.get(cell.tile);
    if (original !== undefined && (original.x !== cell.x || original.y !== cell.y)) {
      return { ok: false, message: "Two different sheet cells name the same stable tile slot." };
    }
  }
  if (hasOutsideAlias(layout, destinations, copy ? [] : sources)) {
    return { ok: false, message: "A tile edited by this move or copy also appears outside its selected cells." };
  }
  const changes: TilesetSheetPixelChange[] = [];
  for (let index = 0; index < sources.length; index += 1) {
    const source: TilesetArtTile | undefined = tiles[sources[index]!.tile!];
    const destination: TilesetArtTile | undefined = tiles[destinations[index]!.tile!];
    if (source === undefined || destination === undefined || source.width !== source.height || source.width !== destination.width || source.height !== destination.height) {
      return { ok: false, message: "The selected tiles no longer have compatible pixel dimensions." };
    }
    for (let y = 0; y < source.height; y += 1) {
      for (let x = 0; x < source.width; x += 1) {
        const from = (y * source.width + x) * 4;
        const to = (y * destination.width + x) * 4;
        const alpha = source.pixels[from + 3] ?? 0;
        if (destination.pixels[to + 3] !== alpha || (alpha !== 0 && (destination.pixels[to] !== source.pixels[from] || destination.pixels[to + 1] !== source.pixels[from + 1] || destination.pixels[to + 2] !== source.pixels[from + 2]))) {
          changes.push({ tile: destinations[index]!.tile!, x, y, rgba: [source.pixels[from] ?? 0, source.pixels[from + 1] ?? 0, source.pixels[from + 2] ?? 0, alpha] });
        }
      }
    }
  }
  if (!copy) {
    const destinationSlots = new Set(destinations.map((cell) => cell.tile));
    for (const sourceCell of sources) {
      if (destinationSlots.has(sourceCell.tile)) continue;
      const source = tiles[sourceCell.tile!];
      if (source === undefined) return { ok: false, message: "A selected tile no longer exists." };
      for (let y = 0; y < source.height; y += 1) {
        for (let x = 0; x < source.width; x += 1) {
          const offset = (y * source.width + x) * 4;
          if ((source.pixels[offset + 3] ?? 0) !== 0) changes.push({ tile: sourceCell.tile!, x, y, rgba: [0, 0, 0, 0] });
        }
      }
    }
  }
  return { ok: true, changes };
}

/**
 * Mirror or flip a complete selected rectangle. Destination `.tstN` identities
 * remain where they are; source cells and their local pixels reverse together.
 * Rotations intentionally remain single-tile operations: rectangular selections
 * have no lossless quarter-turn mapping.
 */
export function tilesetSheetTransformPixels(
  layout: TilesetSheetLayout,
  tiles: readonly TilesetArtTile[],
  selection: TilesetSheetSelection,
  transform: Extract<TilesetArtTransform, "mirror-horizontal" | "flip-vertical">,
): TilesetSheetMoveResult {
  const cells = selectedSheetCells(layout, selection);
  if (typeof cells === "string") return { ok: false, message: cells };
  const duplicate = uniqueSlots(cells, "source");
  if (duplicate !== null) return { ok: false, message: duplicate };
  if (hasOutsideAlias(layout, cells)) return { ok: false, message: "A tile in this transform also appears outside the selection." };
  const changes: TilesetSheetPixelChange[] = [];
  for (const destinationCell of cells) {
    const sourceX = transform === "mirror-horizontal" ? selection.x0 + selection.x1 - destinationCell.x : destinationCell.x;
    const sourceY = transform === "flip-vertical" ? selection.y0 + selection.y1 - destinationCell.y : destinationCell.y;
    const sourceCell = tilesetSheetLayoutCellAt(layout, sourceX, sourceY);
    const source: TilesetArtTile | undefined = sourceCell?.tile === null ? undefined : sourceCell === null ? undefined : tiles[sourceCell.tile];
    const destination: TilesetArtTile | undefined = destinationCell.tile === null ? undefined : tiles[destinationCell.tile];
    if (source === undefined || destination === undefined || source.width !== source.height || source.width !== destination.width || source.height !== destination.height) {
      return { ok: false, message: "The selected tiles no longer have compatible square pixel dimensions." };
    }
    for (let y = 0; y < destination.height; y += 1) {
      for (let x = 0; x < destination.width; x += 1) {
        const sourcePixel = tilesetArtSourcePixelIndex(source.width, x, y, { type: "transform", transform });
        if (sourcePixel === null) return { ok: false, message: "This selected-region transform is not supported." };
        const from = sourcePixel * 4;
        const to = (y * destination.width + x) * 4;
        const alpha = source.pixels[from + 3] ?? 0;
        if (destination.pixels[to + 3] !== alpha || (alpha !== 0 && (destination.pixels[to] !== source.pixels[from] || destination.pixels[to + 1] !== source.pixels[from + 1] || destination.pixels[to + 2] !== source.pixels[from + 2]))) {
          changes.push({ tile: destinationCell.tile!, x, y, rgba: [source.pixels[from] ?? 0, source.pixels[from + 1] ?? 0, source.pixels[from + 2] ?? 0, alpha] });
        }
      }
    }
  }
  return { ok: true, changes };
}
