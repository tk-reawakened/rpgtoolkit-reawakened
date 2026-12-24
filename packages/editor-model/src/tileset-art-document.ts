import { DOS_PALETTE, err, expandTileToRgba, readTileset, writeTileset, type Tileset, type TilesetTile } from "@tk-reawakened/core";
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
import { tilesetArtSourcePixelIndex, type TilesetArtTransformOperation } from "./tileset-art-tools.ts";
import type { DocumentIdentity } from "./identity.ts";

export interface TilesetArtTile {
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA bytes: (y * width + x) * 4. */
  readonly pixels: readonly number[];
}

export interface TilesetPixelChange {
  readonly x: number;
  readonly y: number;
  readonly rgba: readonly [number, number, number, number];
}

export interface PaintTilesetPixelsCommand {
  readonly type: "paint-tileset-pixels";
  /** Zero-based tile index. */
  readonly tile: number;
  readonly changes: readonly TilesetPixelChange[];
}

export interface TilesetSheetPixelChange extends TilesetPixelChange {
  /** Zero-based tile index in the tileset; slot identity is never renumbered. */
  readonly tile: number;
}

/**
 * One atomic gesture whose pixels may span multiple existing tile slots.
 * It does not create, remove, or reorder slots.
 */
export interface PaintTilesetSheetPixelsCommand {
  readonly type: "paint-tileset-sheet-pixels";
  readonly changes: readonly TilesetSheetPixelChange[];
}

export interface TransformTilesetPixelsCommand {
  readonly type: "transform-tileset-pixels";
  /** Zero-based tile index. */
  readonly tile: number;
  readonly operation: TilesetArtTransformOperation;
}

export interface AppendTilesetTileCommand {
  readonly type: "append-tileset-tile";
  readonly size: 16 | 32;
  /** Row-major RGBA bytes: (y * size + x) * 4. */
  readonly rgba: readonly number[];
}

export type TilesetArtCommand = PaintTilesetPixelsCommand | PaintTilesetSheetPixelsCommand | TransformTilesetPixelsCommand | AppendTilesetTileCommand;

export interface TilesetArtFields {
  /** Internal content revision for guarding delayed edits; never persisted in the tileset file. */
  readonly revision: number;
  readonly tileSize: 16 | 32;
  readonly tiles: readonly TilesetArtTile[];
}

export type TilesetArtSnapshot = DocumentSnapshot<TilesetArtCommand> & TilesetArtFields;
export type TilesetArtDocument = EditorDocument<TilesetArtSnapshot, TilesetArtCommand>;
export type TilesetArtOpenResult = GenericOpenResult<TilesetArtDocument>;

const derivedTiles = new WeakMap<TilesetTile, Map<number, TilesetArtTile>>();
const derivedFields = new WeakMap<Tileset, TilesetArtFields>();
const paletteIndices = new Map<number, ReadonlyMap<number, number>>();

function tileView(model: Tileset, tileIndex: number): TilesetArtTile | undefined {
  const stored = model.tiles[tileIndex];
  if (stored === undefined) return undefined;
  let bySize = derivedTiles.get(stored);
  if (bySize === undefined) {
    bySize = new Map();
    derivedTiles.set(stored, bySize);
  }
  const size = model.detail.size;
  const cached = bySize.get(size);
  if (cached !== undefined) return cached;
  const expanded = expandTileToRgba(model, tileIndex);
  if (!expanded.ok) return undefined;
  const pixels = new Array<number>(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const from = (x * size + y) * 4;
      const to = (y * size + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) pixels[to + channel] = expanded.value[from + channel]!;
    }
  }
  const view = { width: size, height: size, pixels };
  bySize.set(size, view);
  return view;
}

function fields(model: Tileset, revision = 0): TilesetArtFields {
  const cached = derivedFields.get(model);
  if (cached !== undefined && cached.revision === revision) return cached;
  const tileSize = model.detail.size;
  if (tileSize !== 16 && tileSize !== 32) throw new Error(`Unexpected editable tileset tile size: ${tileSize}`);
  const result: TilesetArtFields = {
    revision,
    tileSize,
    tiles: model.tiles.map((_, index) => {
      const view = tileView(model, index);
      if (view === undefined) throw new Error(`Could not expand tileset tile ${index}.`);
      return view;
    }),
  };
  derivedFields.set(model, result);
  return result;
}

function paletteIndexMap(limit: 16 | 255): ReadonlyMap<number, number> {
  const existing = paletteIndices.get(limit);
  if (existing !== undefined) return existing;
  const entries = new Map<number, number>();
  for (let index = 0; index < limit; index += 1) {
    const at = index * 3;
    const key = (DOS_PALETTE[at]! << 16) | (DOS_PALETTE[at + 1]! << 8) | DOS_PALETTE[at + 2]!;
    if (!entries.has(key)) entries.set(key, index);
  }
  paletteIndices.set(limit, entries);
  return entries;
}

function colorProblem(model: Tileset, rgba: readonly number[], at = 0): string | null {
  const r = rgba[at]!;
  const g = rgba[at + 1]!;
  const b = rgba[at + 2]!;
  const a = rgba[at + 3]!;
  if (a !== 0 && a !== 255) return "TST pixels cannot represent partial alpha.";
  if (a === 255 && model.detail.bytesPerPixel === 3 && r === 0 && g === 1 && b === 2) {
    return "Opaque RGB(0, 1, 2) is the TST transparency key.";
  }
  if (a === 255 && model.detail.bytesPerPixel === 1) {
    const limit = model.detail.code >= 5 ? 16 : 255;
    if (!paletteIndexMap(limit).has((r << 16) | (g << 8) | b)) {
      return `RGB(${r}, ${g}, ${b}) is not an opaque color in detail ${model.detail.code}'s palette.`;
    }
  }
  return null;
}

function storeRgba(pixels: Uint8Array, offset: number, model: Tileset, rgba: readonly number[], at = 0): void {
  const r = rgba[at]!;
  const g = rgba[at + 1]!;
  const b = rgba[at + 2]!;
  const a = rgba[at + 3]!;
  if (model.detail.bytesPerPixel === 3) {
    pixels[offset] = a === 0 ? 0 : r;
    pixels[offset + 1] = a === 0 ? 1 : g;
    pixels[offset + 2] = a === 0 ? 2 : b;
  } else {
    const limit = model.detail.code >= 5 ? 16 : 255;
    pixels[offset] = a === 0 ? 255 : paletteIndexMap(limit).get((r << 16) | (g << 8) | b)!;
  }
}

function appendTile(model: Tileset, command: AppendTilesetTileCommand): Tileset {
  if (command.size !== model.detail.size || model.tiles.length >= 32_767) return model;
  for (let i = 0; i < command.rgba.length; i += 4) {
    if (colorProblem(model, command.rgba, i) !== null) return model;
  }
  const { size, bytesPerPixel } = model.detail;
  const pixels = new Uint8Array(size * size * bytesPerPixel);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const source = (y * size + x) * 4;
      const target = (x * size + y) * bytesPerPixel;
      storeRgba(pixels, target, model, command.rgba, source);
    }
  }
  return { ...model, tiles: [...model.tiles, { pixels }] };
}

function paint(model: Tileset, command: PaintTilesetPixelsCommand): Tileset {
  if (!Number.isInteger(command.tile) || command.tile < 0 || command.tile >= model.tiles.length) return model;
  const { size, bytesPerPixel } = model.detail;
  for (const change of command.changes) {
    if (colorProblem(model, change.rgba) !== null) return model;
  }
  const original = model.tiles[command.tile]!.pixels;
  const view = tileView(model, command.tile);
  if (view === undefined) return model;
  const latest = new Map<number, TilesetPixelChange>();
  for (const change of command.changes) latest.set(change.y * size + change.x, change);
  let pixels: Uint8Array | undefined;
  for (const [position, change] of latest) {
    const color = change.rgba;
    const displayAt = position * 4;
    if (view.pixels[displayAt + 3] === color[3]
      && (color[3] === 0 || (view.pixels[displayAt] === color[0] && view.pixels[displayAt + 1] === color[1] && view.pixels[displayAt + 2] === color[2]))) continue;
    const storedPosition = change.x * size + change.y;
    const offset = storedPosition * bytesPerPixel;
    if (pixels === undefined) pixels = original.slice();
    storeRgba(pixels, offset, model, color);
  }
  if (pixels === undefined) return model;
  const tiles = model.tiles.slice();
  tiles[command.tile] = { pixels };
  return { ...model, tiles };
}

function sheetPaintProblem(model: Tileset, command: PaintTilesetSheetPixelsCommand): string | null {
  const size = model.detail.size;
  if (command.changes.length === 0) return "A sheet paint gesture must contain at least one pixel.";
  // Validate every destination before writing a single tile, so a cross-cell
  // gesture either applies atomically or leaves every slot untouched.
  for (const change of command.changes) {
    if (!Number.isInteger(change.x) || !Number.isInteger(change.y) || change.x < 0 || change.y < 0 || change.x >= size || change.y >= size) {
      return `Pixel column ${change.x}, row ${change.y} is outside the ${size}×${size} tile.`;
    }
  }
  for (const change of command.changes) {
    if (!Number.isInteger(change.tile) || change.tile < 0 || model.tiles[change.tile] === undefined) {
      return `Tile index ${change.tile} is outside the tileset.`;
    }
  }
  for (const change of command.changes) {
    for (let index = 0; index < 4; index += 1) {
      const channel = change.rgba[index]!;
      if (!Number.isInteger(channel) || channel < 0 || channel > 255) return "Pixel RGBA channels must be integer bytes.";
    }
    const problem = colorProblem(model, change.rgba);
    if (problem !== null) return problem;
  }
  return null;
}

function paintSheet(model: Tileset, command: PaintTilesetSheetPixelsCommand): Tileset {
  if (sheetPaintProblem(model, command) !== null) return model;
  const byTile = new Map<number, TilesetPixelChange[]>();
  for (const change of command.changes) {
    const changes = byTile.get(change.tile);
    if (changes === undefined) byTile.set(change.tile, [{ x: change.x, y: change.y, rgba: change.rgba }]);
    else changes.push({ x: change.x, y: change.y, rgba: change.rgba });
  }
  let next = model;
  for (const [tile, changes] of byTile) next = paint(next, { type: "paint-tileset-pixels", tile, changes });
  return next;
}

function transformStoredPixels(model: Tileset, command: TransformTilesetPixelsCommand): Tileset {
  if (!Number.isInteger(command.tile) || command.tile < 0 || command.tile >= model.tiles.length) return model;
  const { size, bytesPerPixel } = model.detail;
  const original = model.tiles[command.tile]!.pixels;
  let pixels: Uint8Array | undefined;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const targetOffset = (x * size + y) * bytesPerPixel;
      const sourceIndex = tilesetArtSourcePixelIndex(size, x, y, command.operation);
      if (sourceIndex === null) {
        if (bytesPerPixel === 1) {
          if (original[targetOffset] !== 255) {
            pixels ??= original.slice();
            pixels[targetOffset] = 255;
          }
        } else if (original[targetOffset] !== 0 || original[targetOffset + 1] !== 1 || original[targetOffset + 2] !== 2) {
          pixels ??= original.slice();
          pixels[targetOffset] = 0;
          pixels[targetOffset + 1] = 1;
          pixels[targetOffset + 2] = 2;
        }
        continue;
      }
      const sourceX = sourceIndex % size;
      const sourceY = Math.floor(sourceIndex / size);
      const sourceOffset = (sourceX * size + sourceY) * bytesPerPixel;
      let different = false;
      for (let channel = 0; channel < bytesPerPixel; channel += 1) {
        if (original[targetOffset + channel] !== original[sourceOffset + channel]) {
          different = true;
          break;
        }
      }
      if (different) {
        pixels ??= original.slice();
        for (let channel = 0; channel < bytesPerPixel; channel += 1) pixels[targetOffset + channel] = original[sourceOffset + channel]!;
      }
    }
  }
  if (pixels === undefined) return model;
  const tiles = model.tiles.slice();
  tiles[command.tile] = { pixels };
  return { ...model, tiles };
}

function applyCommand(model: Tileset, command: TilesetArtCommand): Tileset {
  if (command.type === "append-tileset-tile") return appendTile(model, command);
  if (command.type === "paint-tileset-pixels") return paint(model, command);
  if (command.type === "paint-tileset-sheet-pixels") return paintSheet(model, command);
  return transformStoredPixels(model, command);
}

function transformName(operation: TilesetArtTransformOperation): string {
  if (operation.type === "scroll") return `Wrap-scroll ${operation.direction}`;
  const labels: Record<typeof operation.transform, string> = {
    "rotate-90-clockwise": "Rotate 90° clockwise",
    "rotate-180": "Rotate 180°",
    "rotate-90-counterclockwise": "Rotate 90° counterclockwise",
    "mirror-horizontal": "Mirror horizontally",
    "flip-vertical": "Flip vertically",
    "cut-upper-left": "Cut upper-left corner",
    "cut-upper-right": "Cut upper-right corner",
    "cut-lower-left": "Cut lower-left corner",
    "cut-lower-right": "Cut lower-right corner",
    "skew-right-wrap": "Skew right (wrap)",
    "skew-left-wrap": "Skew left (wrap)",
    "skew-right-broken": "Skew right (broken)",
    "skew-left-broken": "Skew left (broken)",
  };
  return labels[operation.transform];
}

function refuse(next: Tileset, command: TilesetArtCommand, previous: Tileset): Rejection | null {
  if (command.type === "append-tileset-tile") {
    if (next !== previous) return null;
    if (command.size !== previous.detail.size) {
      return { reason: "invalid", message: `A ${command.size}×${command.size} raster cannot be appended to a ${previous.detail.size}×${previous.detail.size} tileset.` };
    }
    if (previous.tiles.length >= 32_767) {
      return { reason: "invalid", message: "The tileset already has the maximum of 32767 legacy tile slots." };
    }
    for (let i = 0; i < command.rgba.length; i += 4) {
      const problem = colorProblem(previous, command.rgba, i);
      if (problem !== null) return { reason: "invalid", message: problem };
    }
    return { reason: "invalid", message: "The tile could not be appended." };
  }
  if (command.type === "transform-tileset-pixels") {
    if (!Number.isInteger(command.tile) || command.tile < 0 || command.tile >= previous.tiles.length) {
      return { reason: "invalid", message: `Tile index ${command.tile} is outside the tileset.` };
    }
    return next === previous
      ? { reason: "invalid", message: "The transform does not change any stored pixel bytes.", unchanged: true }
      : null;
  }
  if (command.type === "paint-tileset-sheet-pixels") {
    const problem = sheetPaintProblem(previous, command);
    if (problem !== null) return { reason: "invalid", message: problem };
    return next === previous
      ? { reason: "invalid", message: "The gesture does not change any tile pixels.", unchanged: true }
      : null;
  }
  return refusePaint(next, command, previous);
}

function refusePaint(next: Tileset, command: PaintTilesetPixelsCommand, previous: Tileset): Rejection | null {
  const tile = previous.tiles[command.tile];
  const size = previous.detail.size;
  // Bounds are checked for the complete gesture before any colour representability refusal.
  for (const change of command.changes) {
    if (!Number.isInteger(change.x) || !Number.isInteger(change.y) || change.x < 0 || change.y < 0 || change.x >= size || change.y >= size) {
      return { reason: "invalid", message: `Pixel column ${change.x}, row ${change.y} is outside the ${size}×${size} tile.` };
    }
  }
  if (!Number.isInteger(command.tile) || command.tile < 0 || tile === undefined) {
    return { reason: "invalid", message: `Tile index ${command.tile} is outside the tileset.` };
  }
  if (command.changes.length === 0) return { reason: "invalid", message: "A paint gesture must contain at least one pixel." };
  for (const change of command.changes) {
    for (let index = 0; index < 4; index += 1) {
      const channel = change.rgba[index]!;
      if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
        return { reason: "invalid", message: "Pixel RGBA channels must be integer bytes." };
      }
    }
    const problem = colorProblem(previous, change.rgba);
    if (problem !== null) return { reason: "invalid", message: problem };
  }
  if (next === previous) return { reason: "invalid", message: "The gesture does not change any tile pixels." };
  return null;
}

function readOnlyReason(model: Tileset, bytes: Uint8Array): ReadOnlyReason | null {
  const written = writeTileset(model);
  if (!written.ok) return { code: "no-same-version-writer", message: `This tileset has no same-version writer: ${written.error.message}` };
  const first = firstDifference(written.value, bytes);
  return first === null ? null : {
    code: "no-same-version-writer",
    message: `The writer does not reproduce this tileset byte for byte; the first difference is at offset ${first}.`,
  };
}

function isCommand(value: unknown): value is TilesetArtCommand {
  if (typeof value !== "object" || value === null || !("type" in value)) return false;
  if (value.type === "append-tileset-tile") {
    if (!("size" in value) || value.size !== 16 && value.size !== 32
      || !("rgba" in value) || !Array.isArray(value.rgba)
      || value.rgba.length !== value.size * value.size * 4) return false;
    for (let channel = 0; channel < value.rgba.length; channel += 1) {
      const component: unknown = value.rgba[channel];
      if (!Object.hasOwn(value.rgba, channel) || typeof component !== "number" || !Number.isInteger(component) || component < 0 || component > 255) return false;
    }
    return true;
  }
  if (value.type === "transform-tileset-pixels") {
    if (!("tile" in value) || typeof value.tile !== "number" || !Number.isInteger(value.tile)
      || !("operation" in value) || typeof value.operation !== "object" || value.operation === null
      || !("type" in value.operation)) return false;
    const operation = value.operation;
    if (operation.type === "transform" && "transform" in operation && typeof operation.transform === "string") {
      return [
        "rotate-90-clockwise", "rotate-180", "rotate-90-counterclockwise", "mirror-horizontal", "flip-vertical",
        "cut-upper-left", "cut-upper-right", "cut-lower-left", "cut-lower-right", "skew-right-wrap", "skew-left-wrap",
        "skew-right-broken", "skew-left-broken",
      ].includes(operation.transform);
    }
    return operation.type === "scroll" && "direction" in operation && typeof operation.direction === "string"
      && ["north", "south", "east", "west"].includes(operation.direction)
      && "amount" in operation && typeof operation.amount === "number" && Number.isInteger(operation.amount)
      && operation.amount > 0 && operation.amount <= 32;
  }
  if (value.type === "paint-tileset-sheet-pixels") {
    if (!("changes" in value) || !Array.isArray(value.changes) || value.changes.length === 0 || value.changes.length > 1_638_400) return false;
    for (let i = 0; i < value.changes.length; i += 1) {
      if (!(i in value.changes)) return false;
      const change = value.changes[i];
      if (typeof change !== "object" || change === null || !("tile" in change) || typeof change.tile !== "number" || !Number.isInteger(change.tile)
        || !("x" in change) || typeof change.x !== "number" || !Number.isInteger(change.x)
        || !("y" in change) || typeof change.y !== "number" || !Number.isInteger(change.y)
        || !("rgba" in change) || !Array.isArray(change.rgba) || change.rgba.length !== 4) return false;
      for (let channel = 0; channel < 4; channel += 1) {
        const component: unknown = change.rgba[channel];
        if (!(channel in change.rgba) || typeof component !== "number" || !Number.isInteger(component) || component < 0 || component > 255) return false;
      }
    }
    return true;
  }
  if (value.type !== "paint-tileset-pixels" || !("tile" in value) || typeof value.tile !== "number" || !Number.isInteger(value.tile)
    || !("changes" in value) || !Array.isArray(value.changes) || value.changes.length === 0 || value.changes.length > 1024) return false;
  for (let i = 0; i < value.changes.length; i += 1) {
    if (!(i in value.changes)) return false;
    const change = value.changes[i];
    if (typeof change !== "object" || change === null || !("x" in change) || typeof change.x !== "number" || !Number.isInteger(change.x)
      || !("y" in change) || typeof change.y !== "number" || !Number.isInteger(change.y)
      || !("rgba" in change) || !Array.isArray(change.rgba) || change.rgba.length !== 4) return false;
    for (let channel = 0; channel < 4; channel += 1) {
      const component: unknown = change.rgba[channel];
      if (!(channel in change.rgba) || typeof component !== "number" || !Number.isInteger(component) || component < 0 || component > 255) return false;
    }
  }
  return true;
}

export const tilesetArtCodec: DocumentCodec<Tileset, TilesetArtCommand, TilesetArtFields> = {
  kind: "tileset",
  read: (bytes, path) => {
    const read = readTileset(bytes, path);
    if (!read.ok) return read;
    if (read.value.version !== 20 || read.value.detail.isometric) {
      return err({
        ...(path === "" ? {} : { path }),
        offset: read.value.version !== 20 ? 0 : 4,
        section: "docs/spec/formats/tiles.md#tileset-tst-and-isometric-tileset-iso",
        message: "Tileset art documents accept only regular version-20 .tst files with details 1–6.",
      });
    }
    return read;
  },
  write: writeTileset,
  readOnlyReason,
  formatVersion: (model) => model.version,
  isCommand,
  captureStandalone: (command) => command.type === "append-tileset-tile"
    ? Object.freeze({ type: command.type, size: command.size, rgba: Object.freeze(command.rgba.slice()) })
    : null,
  apply: (model, command) => isCommand(command) ? applyCommand(model, command) : model,
  refuse: (next, command, previous) => isCommand(command)
    ? refuse(next, command, previous)
    : { reason: "invalid", message: "The tileset artwork command is malformed." },
  label: (command) => command.type === "paint-tileset-pixels"
    ? `Paint ${command.changes.length} pixel${command.changes.length === 1 ? "" : "s"} on tile ${command.tile + 1}`
    : command.type === "paint-tileset-sheet-pixels"
      ? `Paint ${command.changes.length} sheet pixel${command.changes.length === 1 ? "" : "s"} across ${new Set(command.changes.map((change) => change.tile)).size} tiles`
      : command.type === "transform-tileset-pixels"
        ? `${transformName(command.operation)} on tile ${command.tile + 1}`
        : `Append ${command.size}×${command.size} tile`,
  summary: (model) => `${model.tiles.length} ${model.tiles.length === 1 ? "tile" : "tiles"}, detail ${model.detail.code}`,
  fields,
};

export function openTilesetArtDocument(storage: DocumentStorage, identity: DocumentIdentity): Promise<TilesetArtOpenResult> {
  return openBinaryDocument(tilesetArtCodec, storage, identity);
}

export function createTilesetArtDocument(storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array): TilesetArtOpenResult {
  return createBinaryDocument(tilesetArtCodec, storage, identity, bytes);
}
