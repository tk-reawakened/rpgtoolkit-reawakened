import { BOARD_MAX_CELLS, BinaryReader, boardGrid, readBoard, writeBoard, type Board, type BoardGrid, type BoardShadeLayer, type BoardShadeRecord, type BoardTileRun } from "@tk-reawakened/core";
import {
  createBinaryDocument,
  firstDifference,
  openBinaryDocument,
  type DocumentCodec,
  type DocumentSnapshot,
  type DocumentStorage,
  type EditorDocument,
  type OpenResult as GenericOpenResult,
  type ReadOnlyReason,
  type Rejection,
} from "./binary-document.ts";
import type { DocumentIdentity } from "./identity.ts";
import type { BoardObjectKind } from "./board-objects.ts";

/**
 * The board document (`docs/spec/formats/board.md#vector-layout-minor-4-and-later`, ADR 0026): bytes plus a command
 * stack, over the model `readBoard` returns. The model keeps the stored tile runs, the vectors, programs, sprites,
 * images and the residue the editor does not model (AD-18), so `writeBoard` puts back every datum a command did not
 * touch. Only the vector layout (minor 4 and later) has a writer; an older board is refused with the reader's located
 * error and never upgraded on open (ADR 0022 D2.1).
 */

/** Put one tile on one cell. `tile` is the stored lookup-table reference (`""` is the empty cell); a reference the board has not used is added to its table. */
export interface SetTileCommand {
  readonly type: "set-tile";
  readonly layer: number;
  readonly x: number;
  readonly y: number;
  readonly tile: string;
}

/** One cell of a `set-tiles` command. */
export interface TileAssignment {
  readonly layer: number;
  readonly x: number;
  readonly y: number;
  /** The stored lookup-table reference; `""` is the empty cell. */
  readonly tile: string;
}

/**
 * Give one cell of one layer a tint: the signed RGB (−255…255) that is added to that layer's tile there, as a tile
 * bitmap cell's tint is. The board stores shading per **cast layer** (`docs/spec/formats/board.md#tile-shading`): a shade
 * cast onto layer `c` tints layers `1…c`, so the tint of one layer alone is two shade records, `+tint` on the shade cast
 * onto this layer and `−tint` on the shade cast onto the layer below it. Setting a tint is idempotent: it is the cell's
 * tint on this layer that becomes `r, g, b`, whatever shading the cell already had, and other layers keep theirs.
 */
export interface ShadeAssignment {
  readonly layer: number;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** What the gesture that made a `set-tiles` command was, for the words an undo menu shows. */
export type TileGesture = "draw" | "erase" | "flood" | "rectangle" | "stamp" | "move" | "copy" | "cut" | "paste";

/**
 * Put many tiles in one edit: one gesture of the canvas (a drag, a flood fill, a rectangle, a stamp, a move or copy) is
 * one command, so one undo takes it all back. A cell named twice takes the later tile; a cell that already shows its tile
 * is left alone; the command is refused when it changes nothing.
 */
/**
 * What a command requires of the *stored* board before it applies — a compare-and-set. A cut removes only what it copied:
 * the requirement is checked here, against the authoritative model, so an editor view holding a stale snapshot cannot
 * remove something it did not copy (the split VS Code views case).
 */
export interface BoardPrecondition {
  /** These cells must still show these tiles (on these layers). */
  readonly cells?: readonly TileAssignment[];
  /** These cells must still have these shade channels (their one shading layer's values). */
  readonly shadeCells?: readonly ShadeCell[];
  /** These stored object slots must still be exactly these records. */
  readonly vectors?: Board["vectors"];
  readonly programs?: Board["programs"];
  readonly sprites?: Board["sprites"];
  readonly images?: Board["images"];
  /** The stored lights must still be exactly these (an explicit light conversion's reviewed input). */
  readonly lights?: Board["lights"];
  /** The stored shading layers must still be exactly these (an explicit light conversion's reviewed input). */
  readonly shadeLayers?: Board["shadeLayers"];
  /**
   * The board's grid and projection must still be these: width and height in tiles, layer count and coordinate flags. The shade
   * grid, a light's cells and which projection draws them all follow from them, so a board reloaded in place as a different
   * layout (square to isometric) refuses a conversion that was worked out for the old one.
   */
  readonly grid?: { readonly sizeX: number; readonly sizeY: number; readonly layers: number; readonly coordType: number };
}

export interface SetTilesCommand {
  readonly type: "set-tiles";
  readonly gesture: TileGesture;
  /** What the stored board must still hold for this command to apply (a cut's copied cells). Absent for an ordinary edit. */
  readonly precondition?: BoardPrecondition;
  readonly cells: readonly TileAssignment[];
  /** Tints set in the same edit (a tile bitmap stamp places its cells' tints with its tiles). Absent when there are none. */
  readonly shades?: readonly ShadeAssignment[];
  /** Cells set directly in the board's one shading layer in the same edit (a pasted or cut region's shade). Absent when there are none. */
  readonly shadeCells?: readonly ShadeCell[];
}

/** An accepted edit to board-owned settings or stored object records. */
export interface SetBoardFieldsCommand {
  readonly type: "set-board-fields";
  /** What the stored board must still hold for this command to apply (a cut's copied object slots). Absent for an ordinary edit. */
  readonly precondition?: BoardPrecondition;
  /**
   * A short name for this edit in the board's history, such as "Attach item definition “objects-chest” to the placement"
   * (story 30.4). Absent for the ordinary property label. It is history text only; it is never stored in the board file.
   */
  readonly label?: string;
  readonly fields: {
    readonly links?: Board["links"];
    readonly threads?: Board["threads"];
    readonly constants?: Board["constants"];
    readonly layerTitles?: Board["layerTitles"];
    readonly properties?: Board["properties"];
    readonly vectors?: Board["vectors"];
    readonly programs?: Board["programs"];
    readonly sprites?: Board["sprites"];
    readonly images?: Board["images"];
    /** The precomputed lights; they stay editable until converted to shading. */
    readonly lights?: Board["lights"];
    /** The tile shading layers, as stored (a conversion writes these together with `lights`). */
    readonly shadeLayers?: Board["shadeLayers"];
    /** Coordinate flags for an explicit, reviewed coordinate conversion. */
    readonly coordType?: Board["coordType"];
    /** Cell mapping for a coordinate conversion. */
    readonly tileMatrix?: Board["tileMatrix"];
    /** Stored runs paired with `tileMatrix`. */
    readonly tileRuns?: Board["tileRuns"];
  };
}

/** One cell of a `set-shade-cells` command: the shade the cell is given, each channel a whole number from −255 to 255. */
export interface ShadeCell {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * Set shade cells directly in the board's one shading layer (the Shading mode, `docs/spec/formats/board.md#tile-shading`):
 * one gesture is one command, so one undo takes it all back. A board with no shading gets a layer cast onto every layer;
 * a board with more than one shading layer is refused, because only one is meaningful. A command that changes nothing is refused.
 */
export interface SetShadeCellsCommand {
  readonly type: "set-shade-cells";
  readonly cells: readonly ShadeCell[];
}

export type BoardCommand = SetTileCommand | SetTilesCommand | SetBoardFieldsCommand | SetShadeCellsCommand;

/**
 * What a board adds to the shared snapshot: plain JSON a view can draw and inspect, and a host can post to a webview.
 * Stored object slots are not compacted. The arrays are the model's own and are never changed, so an unchanged board
 * gives the same references.
 */
export interface BoardDocumentFields {
  /** In-memory content revision. Changes on edits, undo, redo and reload, not on selection or Save. */
  readonly revision: number;
  /** The minor version the file was opened at and is saved at (AD-18). */
  readonly minor: number;
  /** Background image reference used by the board preview and visibility control. */
  readonly backgroundImage: string;
  /** The stored grid of every layer (`sizeX × sizeY`, or the rotated square of an iso-rotated board). */
  readonly grid: BoardGrid;
  /** The logical width in tiles (the stored grid of an iso-rotated board is larger). */
  readonly sizeX: number;
  /** The logical height in tiles. */
  readonly sizeY: number;
  /** Coordinate flags that define the board's stored geometry. */
  readonly coordType: number;
  readonly properties: Board["properties"];
  /** Four directional board/program references. */
  readonly links: Board["links"];
  /** Background programs started when the board loads. */
  readonly threads: Board["threads"];
  /** Board constants. */
  readonly constants: Board["constants"];
  /** Layer titles, indexed 0…layers. */
  readonly layerTitles: readonly string[];
  readonly vectors: Board["vectors"];
  readonly programs: Board["programs"];
  readonly sprites: Board["sprites"];
  readonly images: Board["images"];
  /** The tile lookup table: `tileMatrix` holds indices into it, and `""` is the empty cell. */
  readonly lut: readonly string[];
  /** The tile shading layers, as stored (`docs/spec/formats/board.md#tile-shading`). */
  readonly shadeLayers: readonly BoardShadeLayer[];
  /** The precomputed lights, as stored (`docs/spec/formats/board.md#lights`). */
  readonly lights: Board["lights"];
  /** One lookup-table index per cell, layer-major then row-major. */
  readonly tileMatrix: readonly number[];
  /** The count remains read-only. */
  readonly layers: number;
}

export type BoardDocumentSnapshot = DocumentSnapshot<BoardCommand> & BoardDocumentFields;
export type BoardDocument = EditorDocument<BoardDocumentSnapshot, BoardCommand>;
export type BoardOpenResult = GenericOpenResult<BoardDocument>;

/** The most lookup-table entries a board can index: the stored index is a non-negative `i16`. */
const MAX_LUT_ENTRIES = 32768;

/** The tile reference on one cell of a board snapshot or model, or `null` when the cell is outside the board. */
export function boardTileAt(
  board: { readonly grid: BoardGrid; readonly layers: number; readonly lut: readonly string[]; readonly tileMatrix: readonly number[] },
  layer: number,
  x: number,
  y: number,
): string | null {
  const cell = cellOf(board.grid, board.layers, layer, x, y);
  if (cell === null) return null;
  const index = board.tileMatrix[cell];
  return index === undefined ? null : (board.lut[index] ?? null);
}

function cellOf(grid: BoardGrid, layers: number, layer: number, x: number, y: number): number | null {
  if (![layer, x, y].every(Number.isInteger)) return null;
  if (layer < 0 || layer >= layers || x < 0 || x >= grid.width || y < 0 || y >= grid.height) return null;
  return layer * grid.width * grid.height + y * grid.width + x;
}

function cellIndex(board: Board, layer: number, x: number, y: number): number | null {
  return cellOf(boardGrid(board.sizeX, board.sizeY, board.coordType), board.sizeL, layer, x, y);
}

/** One cell's final tile once every assignment of a command is in. */
function finalTiles(board: Board, assignments: readonly TileAssignment[]): Map<number, string> {
  const final = new Map<number, string>();
  for (const assignment of assignments) {
    const cell = cellIndex(board, assignment.layer, assignment.x, assignment.y);
    if (cell !== null) final.set(cell, assignment.tile);
  }
  return final;
}

/**
 * Replace cells. Only the runs that hold a changed cell are split (the runs before and after, and every other run, are
 * kept verbatim), so a save after an edit changes the bytes of those runs and nothing else. Adjacent changed cells that
 * take the same tile become one run.
 */
function assignTiles(board: Board, assignments: readonly TileAssignment[]): Board {
  const final = finalTiles(board, assignments);
  let lut = board.lut;
  const indexOf = new Map<string, number>();
  const lookup = (tile: string): number => {
    const known = indexOf.get(tile);
    if (known !== undefined) return known;
    let index = board.lut.indexOf(tile);
    if (index === -1) {
      if (lut === board.lut) lut = [...board.lut];
      index = (lut as string[]).push(tile) - 1;
    }
    indexOf.set(tile, index);
    return index;
  };
  const changes: [number, number][] = [];
  for (const [cell, tile] of final) {
    // A cell whose stored reference already is this tile keeps its own lookup-table index: a table may hold the same
    // reference twice, and normalising to the first copy would be an edit that changes no tile.
    if (board.lut[board.tileMatrix[cell] ?? -1] === tile) continue;
    const index = lookup(tile);
    if (board.tileMatrix[cell] !== index) changes.push([cell, index]);
  }
  if (changes.length === 0) return board;
  changes.sort((a, b) => a[0] - b[0]);
  const runs: BoardTileRun[] = [];
  let next = 0;
  let start = 0;
  for (const run of board.tileRuns) {
    const end = start + run.count;
    const first = changes[next];
    if (first === undefined || first[0] >= end) {
      runs.push(run);
      start = end;
      continue;
    }
    const pieces: { lutIndex: number; count: number; kept: boolean }[] = [];
    const add = (lutIndex: number, count: number, kept: boolean): void => {
      const last = pieces[pieces.length - 1];
      if (last !== undefined && !kept && !last.kept && last.lutIndex === lutIndex) last.count += count;
      else pieces.push({ lutIndex, count, kept });
    };
    let at = start;
    for (let change = changes[next]; change !== undefined && change[0] < end; change = changes[++next]) {
      if (change[0] > at) add(run.lutIndex, change[0] - at, true);
      add(change[1], 1, false);
      at = change[0] + 1;
    }
    if (at < end) add(run.lutIndex, end - at, true);
    for (const piece of pieces) runs.push({ lutIndex: piece.lutIndex, count: piece.count, marker: piece.kept || piece.count > 1 });
    start = end;
  }
  const tileMatrix = board.tileMatrix.slice();
  for (const [cell, index] of changes) tileMatrix[cell] = index;
  return { ...board, lut, tileMatrix, tileRuns: runs };
}

const SHADE_MIN = -255;
const SHADE_MAX = 255;
/** The stored range of a shade channel (a board's shade records are `i16`; baking a light can take one past ±255). */
export const STORED_SHADE_MIN = -32_768;
export const STORED_SHADE_MAX = 32_767;
/** The range `planShadeCells` checks a channel against: the typed brush's ±255 unless a caller allows the stored range. */
export interface ShadeLimits {
  readonly min: number;
  readonly max: number;
}
const PAINTABLE: ShadeLimits = { min: SHADE_MIN, max: SHADE_MAX };
const STORED_SHADE: ShadeLimits = { min: STORED_SHADE_MIN, max: STORED_SHADE_MAX };

/** One shade layer's cells, three channels each, row by row, in 32 bits so that sums of many shades are exact until they are checked against ±255; `null` when its records cover more cells than the grid (a file the editor will not rewrite). */
export function decodeShade(layer: BoardShadeLayer, cells: number): Int32Array | null {
  const values = new Int32Array(cells * 3);
  let at = 0;
  for (const record of layer.records) {
    const count = record.runCount > 1 ? record.runCount : 1;
    if (at + count > cells) return null;
    for (let run = 0; run < count; run += 1, at += 1) {
      values[at * 3] = record.r;
      values[at * 3 + 1] = record.g;
      values[at * 3 + 2] = record.b;
    }
  }
  return values;
}

/** Run-length encode shade cells: equal neighbours become one record (the stored count is at most an `i16`). */
export function encodeShade(values: Int32Array, cells: number): BoardShadeRecord[] {
  const records: BoardShadeRecord[] = [];
  for (let at = 0; at < cells;) {
    const r = values[at * 3]!;
    const g = values[at * 3 + 1]!;
    const b = values[at * 3 + 2]!;
    let end = at + 1;
    while (end < cells && end - at < 32_767 && values[end * 3] === r && values[end * 3 + 1] === g && values[end * 3 + 2] === b) end += 1;
    records.push({ runCount: end - at > 1 ? end - at : 1, r, g, b });
    at = end;
  }
  return records;
}

/**
 * Work out the shade layers after setting `shades`, or why they cannot be set. For each assignment the cell's tint on that
 * layer alone (every shade cast onto that layer or a higher one, and the all-layer shade) becomes the wanted tint: the
 * difference is added to the shade cast onto the layer and taken from the shade cast onto the layer below it.
 */
function planShades(board: Board, shades: readonly ShadeAssignment[]): { readonly ok: true; readonly layers: readonly BoardShadeLayer[] } | { readonly ok: false; readonly message: string } {
  if (shades.length === 0) return { ok: true, layers: board.shadeLayers };
  const grid = boardGrid(board.sizeX, board.sizeY, board.coordType);
  const cells = grid.width * grid.height;
  const decoded: (Int32Array | null)[] = [];
  const layers = [...board.shadeLayers];
  const values = (index: number): Int32Array | null => {
    if (decoded[index] === undefined) decoded[index] = decodeShade(layers[index]!, cells);
    return decoded[index]!;
  };
  /** The shade layer cast onto `castLayer`, made when the board has none. */
  const castOnto = (castLayer: number): number => {
    const found = layers.findIndex((layer) => layer.castLayer === castLayer);
    if (found !== -1) return found;
    layers.push({ castLayer, records: encodeShade(new Int32Array(cells * 3), cells) });
    return layers.length - 1;
  };
  const changed = new Set<number>();
  const touched: [number, number][] = [];
  // One wanted tint per cell *and layer*: the same cell on two layers is two assignments, and a later one for the same layer wins.
  const final = new Map<number, ShadeAssignment>();
  for (const shade of shades) {
    const key = cellOf(grid, board.sizeL, shade.layer, shade.x, shade.y);
    // A tint for a place the board does not have is a refusal, never a silent skip: the command is all or nothing.
    if (key === null) return { ok: false, message: `Layer ${shade.layer}, column ${shade.x}, row ${shade.y} is outside the board, so it cannot be tinted.` };
    final.set(key, shade);
  }
  const edits: { cell: number; layerNumber: number; delta: readonly [number, number, number] }[] = [];
  for (const shade of final.values()) {
    // The shading has no layers of its own: a cell is its place in the grid.
    const cell = shade.y * grid.width + shade.x;
    const layerNumber = shade.layer + 1;
    const wanted = [shade.r, shade.g, shade.b] as const;
    if (!wanted.every((channel) => Number.isInteger(channel) && channel >= SHADE_MIN && channel <= SHADE_MAX)) {
      return { ok: false, message: `A tint is three whole numbers from ${SHADE_MIN} to ${SHADE_MAX}.` };
    }
    const effective = [0, 0, 0];
    for (let index = 0; index < layers.length; index += 1) {
      const castLayer = layers[index]!.castLayer;
      if (castLayer !== 0 && castLayer < layerNumber) continue;
      const decodedLayer = values(index);
      if (decodedLayer === null) return { ok: false, message: "This board's shading covers more cells than its grid, which the editor does not rewrite." };
      for (let channel = 0; channel < 3; channel += 1) effective[channel]! += decodedLayer[cell * 3 + channel]!;
    }
    edits.push({ cell, layerNumber, delta: [wanted[0] - effective[0]!, wanted[1] - effective[1]!, wanted[2] - effective[2]!] });
  }
  for (const edit of edits) {
    if (edit.delta.every((channel) => channel === 0)) continue;
    // A shade cast onto layer `n` tints layers 1…n, so the tint of layer `n` alone is +delta there and −delta cast onto `n − 1`.
    const casts: readonly [number, number][] = edit.layerNumber === 1 ? [[1, 1]] : [[edit.layerNumber, 1], [edit.layerNumber - 1, -1]];
    for (const [castLayer, sign] of casts) {
      const index = castOnto(castLayer);
      const decodedLayer = values(index);
      if (decodedLayer === null) return { ok: false, message: "This board's shading covers more cells than its grid, which the editor does not rewrite." };
      // Every delta is added first and the bounds are checked on the final values, so the order of the assignments never decides.
      for (let channel = 0; channel < 3; channel += 1) decodedLayer[edit.cell * 3 + channel] = decodedLayer[edit.cell * 3 + channel]! + sign * edit.delta[channel]!;
      changed.add(index);
      touched.push([index, edit.cell]);
    }
  }
  for (const [index, cell] of touched) {
    const cast = decoded[index]!;
    for (let channel = 0; channel < 3; channel += 1) {
      const final = cast[cell * 3 + channel]!;
      if (final < SHADE_MIN || final > SHADE_MAX) return { ok: false, message: `The shading at column ${(cell % grid.width) + 1}, row ${Math.floor(cell / grid.width) + 1} cannot hold that tint: a shade is at most ${SHADE_MAX} either way.` };
    }
  }
  if (changed.size === 0) return { ok: true, layers: board.shadeLayers };
  for (const index of changed) layers[index] = { castLayer: layers[index]!.castLayer, records: encodeShade(decoded[index]!, cells) };
  return { ok: true, layers };
}

/** The shade layers after setting `cells`, or why they cannot be set. `limits` is ±255 unless a caller allows the stored range. */
export function planShadeCells(board: Board, cells: readonly ShadeCell[], limits: ShadeLimits = PAINTABLE): { readonly ok: true; readonly layers: readonly BoardShadeLayer[] } | { readonly ok: false; readonly message: string } {
  if (board.shadeLayers.length > 1) return { ok: false, message: "This board has more than one shading layer; only one is meaningful, so the shading cannot be painted." };
  const grid = boardGrid(board.sizeX, board.sizeY, board.coordType);
  const count = grid.width * grid.height;
  const layer = board.shadeLayers[0] ?? { castLayer: board.sizeL, records: encodeShade(new Int32Array(count * 3), count) };
  const values = decodeShade(layer, count);
  if (values === null) return { ok: false, message: "This board's shading covers more cells than its grid, which the editor will not repaint." };
  for (const cell of cells) {
    if (!Number.isInteger(cell.x) || !Number.isInteger(cell.y) || cell.x < 0 || cell.y < 0 || cell.x >= grid.width || cell.y >= grid.height) {
      return { ok: false, message: `Column ${cell.x}, row ${cell.y} is outside the board, so it cannot be shaded.` };
    }
    if (![cell.r, cell.g, cell.b].every((channel) => Number.isInteger(channel) && channel >= limits.min && channel <= limits.max)) {
      return { ok: false, message: `A shade is three whole numbers from ${limits.min} to ${limits.max}.` };
    }
  }
  // A board without a shading layer reads as zeros, so asking for zeros changes nothing and creates no layer.
  let changed = false;
  for (const cell of cells) {
    const at = (cell.y * grid.width + cell.x) * 3;
    if (values[at] !== cell.r || values[at + 1] !== cell.g || values[at + 2] !== cell.b) changed = true;
    values[at] = cell.r;
    values[at + 1] = cell.g;
    values[at + 2] = cell.b;
  }
  if (!changed) return { ok: true, layers: board.shadeLayers };
  return { ok: true, layers: [{ castLayer: layer.castLayer, records: encodeShade(values, count) }] };
}

function applyCommand(board: Board, command: BoardCommand): Board {
  if (command.type === "set-shade-cells") {
    const planned = planShadeCells(board, command.cells);
    return planned.ok && planned.layers !== board.shadeLayers ? { ...board, shadeLayers: planned.layers } : board;
  }
  if (command.type === "set-board-fields") {
    return {
      ...board,
      ...(command.fields.links === undefined ? {} : { links: command.fields.links }),
      ...(command.fields.threads === undefined ? {} : { threads: command.fields.threads }),
      ...(command.fields.constants === undefined ? {} : { constants: command.fields.constants }),
      ...(command.fields.layerTitles === undefined ? {} : { layerTitles: command.fields.layerTitles }),
      ...(command.fields.properties === undefined ? {} : { properties: command.fields.properties }),
      ...(command.fields.vectors === undefined ? {} : { vectors: command.fields.vectors }),
      ...(command.fields.programs === undefined ? {} : { programs: command.fields.programs }),
      ...(command.fields.sprites === undefined ? {} : { sprites: command.fields.sprites }),
      ...(command.fields.images === undefined ? {} : { images: command.fields.images }),
      ...(command.fields.lights === undefined ? {} : { lights: command.fields.lights }),
      ...(command.fields.shadeLayers === undefined ? {} : { shadeLayers: command.fields.shadeLayers }),
      ...(command.fields.coordType === undefined ? {} : { coordType: command.fields.coordType }),
      ...(command.fields.tileMatrix === undefined ? {} : { tileMatrix: command.fields.tileMatrix }),
      ...(command.fields.tileRuns === undefined ? {} : { tileRuns: command.fields.tileRuns }),
    };
  }
  if (command.type === "set-tile") return assignTiles(board, [command]);
  const tiled = assignTiles(board, command.cells);
  const tinted = command.shades === undefined || command.shades.length === 0 ? tiled : (() => {
    const planned = planShades(tiled, command.shades);
    return planned.ok && planned.layers !== tiled.shadeLayers ? { ...tiled, shadeLayers: planned.layers } : tiled;
  })();
  if (command.shadeCells === undefined || command.shadeCells.length === 0) return tinted;
  const painted = planShadeCells(tinted, command.shadeCells, STORED_SHADE);
  return painted.ok && painted.layers !== tinted.shadeLayers ? { ...tinted, shadeLayers: painted.layers } : tinted;
}

function readOnlyReason(model: Board, bytes: Uint8Array): ReadOnlyReason | null {
  const written = writeBoard(model);
  if (!written.ok) {
    return {
      code: "no-same-version-writer",
      message: `This board (minor ${model.minor}) has no writer that keeps its version: ${written.error.message}`,
    };
  }
  const first = firstDifference(written.value, bytes);
  if (first === null) return null;
  return {
    code: "no-same-version-writer",
    message: `The writer does not reproduce this board (minor ${model.minor}) byte for byte; the first difference is at offset ${first}.`,
  };
}

/** The cells a tile command names. */
function assignmentsOf(command: SetTileCommand | SetTilesCommand): readonly TileAssignment[] {
  return command.type === "set-tile" ? [command] : command.cells;
}

/** Stored record values have no property-order contract. Arrays, raw flags and every named field do. */
export function sameStoredValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameStoredValue(value, right[index]));
  }
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) return false;
  const first = left as Record<string, unknown>;
  const second = right as Record<string, unknown>;
  const keys = Object.keys(first);
  return keys.length === Object.keys(second).length
    && keys.every((key) => Object.hasOwn(second, key) && sameStoredValue(first[key], second[key]));
}

/** The tile a stored cell shows now, `null` when the cell is outside the board. */
function storedTile(board: Board, layer: number, x: number, y: number): string | null {
  const cell = cellIndex(board, layer, x, y);
  if (cell === null) return null;
  return board.lut[board.tileMatrix[cell] ?? -1] ?? "";
}

/** Why a command's precondition is not met, or `null` when it is (or there is none). */
function unmetPrecondition(previous: Board, precondition: BoardPrecondition | undefined): string | null {
  if (precondition === undefined) return null;
  const changed = "The board changed since this edit was prepared, so applying it would change something that was not read. Nothing was changed.";
  for (const cell of precondition.cells ?? []) {
    if (storedTile(previous, cell.layer, cell.x, cell.y) !== cell.tile) return changed;
  }
  const shadeCells = precondition.shadeCells ?? [];
  if (shadeCells.length > 0) {
    const layer = previous.shadeLayers.length === 1 ? previous.shadeLayers[0]! : null;
    const grid = boardGrid(previous.sizeX, previous.sizeY, previous.coordType);
    const values = layer === null ? null : decodeShade(layer, grid.width * grid.height);
    if (layer === null || values === null) return changed;
    for (const cell of shadeCells) {
      const at = (cell.y * grid.width + cell.x) * 3;
      if (values[at] !== cell.r || values[at + 1] !== cell.g || values[at + 2] !== cell.b) return changed;
    }
  }
  const grid = precondition.grid;
  if (grid !== undefined && (previous.sizeX !== grid.sizeX || previous.sizeY !== grid.sizeY || previous.sizeL !== grid.layers || previous.coordType !== grid.coordType)) return changed;
  for (const family of ["vectors", "programs", "sprites", "images", "lights", "shadeLayers"] as const) {
    const wanted = precondition[family];
    if (wanted !== undefined && !sameStoredValue(previous[family], wanted)) return changed;
  }
  return null;
}

function refuse(next: Board, command: BoardCommand, previous: Board): Rejection | null {
  const unmet = unmetPrecondition(previous, command.type === "set-tile" || command.type === "set-shade-cells" ? undefined : command.precondition);
  if (unmet !== null) return { reason: "invalid", message: unmet };
  if (command.type === "set-shade-cells") {
    const planned = planShadeCells(previous, command.cells);
    if (!planned.ok) return { reason: "invalid", message: planned.message };
    if (next === previous) return { reason: "invalid", message: "Those cells already have that shade.", unchanged: true };
    const written = writeBoard(next);
    if (!written.ok) return { reason: "invalid", message: written.error.message };
    return null;
  }
  if (command.type === "set-board-fields") {
    if (next === previous) return { reason: "invalid", message: "The board settings are unchanged.", unchanged: true };
    if (command.fields.lights !== undefined && !isLights(command.fields.lights)) {
      return { reason: "invalid", message: "A light is a spotlight with three nodes or a gradient with two, and two colours with channels from −255 to 255." };
    }
    if (command.fields.shadeLayers !== undefined && !isShadeLayers(command.fields.shadeLayers)) return { reason: "invalid", message: "The shading layers are not whole numbers." };
    const written = writeBoard(next);
    if (!written.ok) return { reason: "invalid", message: written.error.message };
    const reread = readBoard(new BinaryReader(written.value));
    if (!reread.ok) return { reason: "invalid", message: reread.error.message };
    const actual = reread.value as unknown as Record<string, unknown>;
    for (const [field, requested] of Object.entries(command.fields)) {
      if (!sameStoredValue(requested, actual[field])) {
        return { reason: "invalid", message: `The ${field} value cannot be stored exactly as entered.` };
      }
    }
    const roundTrip = writeBoard(reread.value);
    if (!roundTrip.ok || firstDifference(written.value, roundTrip.value) !== null) {
      return { reason: "invalid", message: "The board settings cannot be stored exactly as entered." };
    }
    return null;
  }
  const assignments = assignmentsOf(command);
  for (const assignment of assignments) {
    if (cellIndex(next, assignment.layer, assignment.x, assignment.y) === null) {
      return { reason: "invalid", message: `Layer ${assignment.layer}, column ${assignment.x}, row ${assignment.y} is outside the board.` };
    }
    if (typeof assignment.tile !== "string") return { reason: "invalid", message: "A tile is named by a text reference." };
  }
  if (command.type === "set-tiles" && command.shades !== undefined) {
    const planned = planShades(previous, command.shades);
    if (!planned.ok) return { reason: "invalid", message: planned.message };
  }
  if (command.type === "set-tiles" && command.shadeCells !== undefined && command.shadeCells.length > 0) {
    const planned = planShadeCells(previous, command.shadeCells, STORED_SHADE);
    if (!planned.ok) return { reason: "invalid", message: planned.message };
  }
  if (next === previous) {
    return { reason: "invalid", unchanged: true, message: assignments.length === 1 ? "That cell already shows that tile." : "Those cells already show those tiles." };
  }
  if (next.lut.length > MAX_LUT_ENTRIES) {
    return { reason: "invalid", message: `The board already names ${MAX_LUT_ENTRIES} different tiles; it cannot name another.` };
  }
  const written = writeBoard(next);
  if (!written.ok) return { reason: "invalid", message: written.error.message };
  const reread = readBoard(new BinaryReader(written.value));
  if (!reread.ok) return { reason: "invalid", message: reread.error.message };
  for (const [cell, tile] of finalTiles(next, assignments)) {
    const index = reread.value.tileMatrix[cell];
    if (index === undefined || reread.value.lut[index] !== tile) {
      return { reason: "invalid", message: "That tile reference cannot be stored in the file exactly as typed." };
    }
  }
  return null;
}

function isShade(value: unknown): value is ShadeAssignment {
  return typeof value === "object" && value !== null
    && "layer" in value && typeof value.layer === "number" && "x" in value && typeof value.x === "number" && "y" in value && typeof value.y === "number"
    && "r" in value && typeof value.r === "number" && "g" in value && typeof value.g === "number" && "b" in value && typeof value.b === "number";
}

function isAssignment(value: unknown): value is TileAssignment {
  return typeof value === "object" && value !== null
    && "layer" in value && typeof value.layer === "number" && "x" in value && typeof value.x === "number"
    && "y" in value && typeof value.y === "number" && "tile" in value && typeof value.tile === "string";
}
function isRgb(value: unknown): value is { readonly r: number; readonly g: number; readonly b: number } {
  if (typeof value !== "object" || value === null) return false;
  const rgb = value as Record<string, unknown>;
  return ["r", "g", "b"].every((channel) => typeof rgb[channel] === "number" && Number.isFinite(rgb[channel]));
}

function isBoardProperties(value: unknown): value is Board["properties"] {
  if (typeof value !== "object" || value === null) return false;
  const properties = value as Record<string, unknown>;
  const start = properties.start;
  return typeof properties.backgroundImage === "string"
    && typeof properties.backgroundDrawType === "number" && Number.isFinite(properties.backgroundDrawType)
    && isRgb(properties.backgroundColour)
    && typeof properties.backgroundMusic === "string"
    && typeof properties.enterPrg === "string"
    && typeof properties.battleBackground === "string"
    && typeof properties.battleSkill === "number" && Number.isFinite(properties.battleSkill)
    && typeof properties.allowBattles === "number" && Number.isFinite(properties.allowBattles)
    && typeof properties.disableSaving === "number" && Number.isFinite(properties.disableSaving)
    && isRgb(properties.ambient)
    && typeof start === "object" && start !== null
    && ["x", "y", "layer"].every((key) => typeof (start as Record<string, unknown>)[key] === "number" && Number.isFinite((start as Record<string, unknown>)[key]));
}

function isBoardLinks(value: unknown): value is Board["links"] {
  if (typeof value !== "object" || value === null) return false;
  const links = value as Record<string, unknown>;
  return ["north", "south", "east", "west"].every((key) => typeof links[key] === "string");
}

const OBJECT_FIELDS: Readonly<Record<BoardObjectKind, { readonly strings: readonly string[]; readonly numbers: readonly string[] }>> = {
  vectors: { strings: ["handle"], numbers: ["attributes", "closed", "layer", "type"] },
  programs: { strings: ["program", "graphic", "initialVar", "initialValue", "finalVar", "finalValue", "handle"], numbers: ["activate", "activationType", "repeatDistance", "layer", "closed"] },
  sprites: { strings: ["itemFile", "activationPrg", "multitaskPrg", "initialVar", "initialValue", "finalVar", "finalValue", "loadingVar", "loadingValue"], numbers: ["activate", "activationType", "x", "y", "layer", "reserved"] },
  images: { strings: ["file"], numbers: ["left", "top", "layer", "drawType", "reserved"] },
};

export function isBoardObjectRecords(value: unknown, kind: BoardObjectKind): boolean {
  if (!Array.isArray(value)) return false;
  const fields = OBJECT_FIELDS[kind];
  return value.every((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return false;
    const record = entry as Record<string, unknown>;
    if (!fields.strings.every((key) => typeof record[key] === "string")
      || !fields.numbers.every((key) => typeof record[key] === "number" && Number.isFinite(record[key]))) return false;
    if (kind === "vectors" || kind === "programs") {
      return Array.isArray(record.points) && record.points.every((point: unknown) => typeof point === "object" && point !== null
        && "x" in point && typeof point.x === "number" && Number.isFinite(point.x)
        && "y" in point && typeof point.y === "number" && Number.isFinite(point.y));
    }
    if (kind !== "images") return true;
    return isRgb(record.transparent);
  });
}
function isBoardTileRun(value: unknown): value is BoardTileRun {
  if (typeof value !== "object" || value === null) return false;
  const run = value as Record<string, unknown>;
  return Number.isInteger(run.lutIndex) && (run.lutIndex as number) >= 0 && (run.lutIndex as number) < MAX_LUT_ENTRIES
    && Number.isInteger(run.count) && (run.count as number) >= 1 && (run.count as number) <= 32_768
    && typeof run.marker === "boolean";
}

function isPoint(value: unknown): boolean {
  return typeof value === "object" && value !== null && "x" in value && typeof value.x === "number" && Number.isInteger(value.x)
    && "y" in value && typeof value.y === "number" && Number.isInteger(value.y);
}

/** A stored shade channel: a whole number the board's `i16` shade record holds (a baked light may pass ±255). */
function isStoredShadeChannel(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= STORED_SHADE_MIN && value <= STORED_SHADE_MAX;
}

function isShadeChannel(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= SHADE_MIN && value <= SHADE_MAX;
}

/** A light is a spotlight (3 nodes) or a gradient (2 nodes) with two colours of whole-number channels from −255 to 255. */
function isLights(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.every((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return false;
    const light = entry as Record<string, unknown>;
    if (typeof light.layer !== "number" || !Number.isInteger(light.layer)) return false;
    if (light.type !== 0 && light.type !== 1 && light.type !== 2) return false;
    if (!Array.isArray(light.nodes) || light.nodes.length !== (light.type === 0 ? 3 : 2) || !light.nodes.every(isPoint)) return false;
    return Array.isArray(light.colours) && light.colours.length === 2
      && light.colours.every((colour: unknown) => isRgb(colour) && ["r", "g", "b"].every((channel) => isShadeChannel((colour as Record<string, unknown>)[channel])));
  });
}

/** A command's compare-and-set requirement, as sent over a bridge: known fields only, each of its stored shape. */
function isPrecondition(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const precondition = value as Record<string, unknown>;
  if (!Object.keys(precondition).every((key) => ["cells", "shadeCells", "vectors", "programs", "sprites", "images", "lights", "shadeLayers", "grid"].includes(key))) return false;
  if (precondition.grid !== undefined) {
    const grid = precondition.grid as Record<string, unknown> | null;
    if (typeof grid !== "object" || grid === null || !["sizeX", "sizeY", "layers", "coordType"].every((key) => Number.isInteger(grid[key]))) return false;
  }
  if (precondition.cells !== undefined && !(Array.isArray(precondition.cells) && precondition.cells.length <= BOARD_MAX_CELLS && precondition.cells.every(isAssignment))) return false;
  if (precondition.shadeCells !== undefined && !(Array.isArray(precondition.shadeCells) && precondition.shadeCells.length <= BOARD_MAX_CELLS
    && precondition.shadeCells.every((cell: unknown) => isPoint(cell) && ["r", "g", "b"].every((channel) => isStoredShadeChannel((cell as Record<string, unknown>)[channel]))))) return false;
  // Lights and shading layers are only compared for equality, so any array is a safe requirement (a legacy light with extra nodes can still be required).
  if (precondition.lights !== undefined && !Array.isArray(precondition.lights)) return false;
  if (precondition.shadeLayers !== undefined && !isShadeLayers(precondition.shadeLayers)) return false;
  return (["vectors", "programs", "sprites", "images"] as const).every((family) => precondition[family] === undefined || isBoardObjectRecords(precondition[family], family));
}

function isShadeLayers(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.every((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return false;
    const layer = entry as Record<string, unknown>;
    return typeof layer.castLayer === "number" && Number.isInteger(layer.castLayer) && Array.isArray(layer.records)
      && layer.records.every((record: unknown) => typeof record === "object" && record !== null
        && ["runCount", "r", "g", "b"].every((key) => typeof (record as Record<string, unknown>)[key] === "number" && Number.isInteger((record as Record<string, unknown>)[key])));
  });
}

const GESTURES: readonly string[] = ["draw", "erase", "flood", "rectangle", "stamp", "move", "copy", "cut", "paste"];

const GESTURE_WORDS: Readonly<Record<TileGesture, string>> = {
  draw: "Draw",
  erase: "Erase",
  flood: "Flood fill",
  rectangle: "Rectangle",
  stamp: "Stamp",
  move: "Move",
  copy: "Copy",
  cut: "Cut",
  paste: "Paste",
};

/** The board's codec. */
export const boardCodec: DocumentCodec<Board, BoardCommand, BoardDocumentFields> = {
  kind: "board",
  read: (bytes, path) => readBoard(new BinaryReader(bytes, path)),
  write: writeBoard,
  readOnlyReason,
  isCommand: (value): value is BoardCommand => {
    if (typeof value !== "object" || value === null || !("type" in value)) return false;
    if (value.type === "set-tile") return isAssignment(value);
    if (value.type === "set-shade-cells") {
      return "cells" in value && Array.isArray(value.cells) && value.cells.length <= BOARD_MAX_CELLS
        && value.cells.every((cell: unknown) => isPoint(cell) && isShadeChannel((cell as Record<string, unknown>).r) && isShadeChannel((cell as Record<string, unknown>).g) && isShadeChannel((cell as Record<string, unknown>).b));
    }
    if (value.type === "set-board-fields" && "fields" in value && typeof value.fields === "object" && value.fields !== null) {
      const fields = value.fields as Record<string, unknown>;
      return ("precondition" in value ? value.precondition === undefined || isPrecondition(value.precondition) : true)
        && ("label" in value ? value.label === undefined || typeof value.label === "string" && value.label.trim() !== "" && value.label.length <= 120 && !/[\u0000-\u001f]/.test(value.label) : true)
        && Object.keys(fields).every((key) => ["links", "threads", "constants", "layerTitles", "properties", "vectors", "programs", "sprites", "images", "lights", "shadeLayers", "coordType", "tileMatrix", "tileRuns"].includes(key))
        && (fields.links === undefined || isBoardLinks(fields.links))
        && (fields.threads === undefined || (Array.isArray(fields.threads) && fields.threads.every((entry) => typeof entry === "string")))
        && (fields.constants === undefined || (Array.isArray(fields.constants) && fields.constants.every((entry) => typeof entry === "string")))
        && (fields.layerTitles === undefined || (Array.isArray(fields.layerTitles) && fields.layerTitles.every((entry) => typeof entry === "string")))
        && (fields.properties === undefined || isBoardProperties(fields.properties))
        && (fields.vectors === undefined || isBoardObjectRecords(fields.vectors, "vectors"))
        && (fields.programs === undefined || isBoardObjectRecords(fields.programs, "programs"))
        && (fields.sprites === undefined || isBoardObjectRecords(fields.sprites, "sprites"))
        && (fields.images === undefined || isBoardObjectRecords(fields.images, "images"))
        && (fields.lights === undefined || isLights(fields.lights))
        && (fields.shadeLayers === undefined || isShadeLayers(fields.shadeLayers))
        && (fields.coordType === undefined || Number.isInteger(fields.coordType) && (fields.coordType as number) >= -32_768 && (fields.coordType as number) <= 32_767)
        && (fields.tileMatrix === undefined || Array.isArray(fields.tileMatrix) && fields.tileMatrix.length <= BOARD_MAX_CELLS && fields.tileMatrix.every((index: unknown) => Number.isInteger(index) && (index as number) >= 0 && (index as number) < MAX_LUT_ENTRIES))
        && (fields.tileRuns === undefined || Array.isArray(fields.tileRuns) && fields.tileRuns.length <= BOARD_MAX_CELLS && fields.tileRuns.every(isBoardTileRun));
    }
    return value.type === "set-tiles" && "gesture" in value && typeof value.gesture === "string" && GESTURES.includes(value.gesture)
      && "cells" in value && Array.isArray(value.cells) && value.cells.length <= BOARD_MAX_CELLS && value.cells.every(isAssignment)
      && (!("shades" in value) || value.shades === undefined || (Array.isArray(value.shades) && value.shades.length <= BOARD_MAX_CELLS && value.shades.every(isShade)))
      && (!("precondition" in value) || value.precondition === undefined || isPrecondition(value.precondition))
      && (!("shadeCells" in value) || value.shadeCells === undefined || (Array.isArray(value.shadeCells) && value.shadeCells.length <= BOARD_MAX_CELLS
        && value.shadeCells.every((cell: unknown) => isPoint(cell) && ["r", "g", "b"].every((channel) => isStoredShadeChannel((cell as Record<string, unknown>)[channel])))));
  },
  apply: applyCommand,
  refuse,
  label: (command) => {
    if (command.type === "set-board-fields") return command.label !== undefined ? command.label
      : command.fields.coordType !== undefined ? "Convert board coordinates"
        : command.fields.lights !== undefined || command.fields.shadeLayers !== undefined ? "Edit lights and shading" : "Edit board properties";
    if (command.type === "set-shade-cells") return `Shade ${command.cells.length} ${command.cells.length === 1 ? "cell" : "cells"}`;
    if (command.type === "set-tiles") {
      const count = Math.max(command.cells.length, command.shadeCells?.length ?? 0);
      return `${GESTURE_WORDS[command.gesture]} ${count} ${count === 1 ? "cell" : "cells"} on layer ${command.cells[0] === undefined ? 0 : command.cells[0].layer + 1}`;
    }
    return `Put ${command.tile === "" ? "an empty cell" : `"${command.tile}"`} at layer ${command.layer}, column ${command.x}, row ${command.y}`;
  },
  summary: (model) => `${model.sizeX}×${model.sizeY} board, ${model.sizeL} layers`,
  fields: (model, revision = 0) => ({
    revision,
    minor: model.minor,
    backgroundImage: model.properties.backgroundImage,
    grid: boardGrid(model.sizeX, model.sizeY, model.coordType),
    sizeX: model.sizeX,
    sizeY: model.sizeY,
    coordType: model.coordType,
    layers: model.sizeL,
    layerTitles: model.layerTitles,
    properties: model.properties,
    links: model.links,
    threads: model.threads,
    constants: model.constants,
    vectors: model.vectors,
    programs: model.programs,
    sprites: model.sprites,
    images: model.images,
    lut: model.lut,
    tileMatrix: model.tileMatrix,
    shadeLayers: model.shadeLayers,
    lights: model.lights,
  }),
};

/** Read the board at `identity.path` through `storage` and open it. */
export function openBoardDocument(storage: DocumentStorage, identity: DocumentIdentity): Promise<BoardOpenResult> {
  return openBinaryDocument(boardCodec, storage, identity);
}

/** Open a board document over bytes already in hand. */
export function createBoardDocument(storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array): BoardOpenResult {
  return createBinaryDocument(boardCodec, storage, identity, bytes);
}
