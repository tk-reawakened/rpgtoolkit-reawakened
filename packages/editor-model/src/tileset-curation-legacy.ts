import {
  DOS_PALETTE,
  decodeCp1252,
  expandSingleTileToRgba,
  expandTileToRgba,
  readSingleTile,
  readTileset,
  tilesetDetail,
  writeSingleTile,
  writeTileset,
  type FormatError,
  type Result,
  type SingleTile,
  type Tileset,
  type TilesetTile,
} from "@tk-reawakened/core";
import { platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";
import { convertTilesetArtTileToIso } from "./tileset-art-iso-conversion.ts";
import type { TilesetArtTile } from "./tileset-art-document.ts";

const SECTION = "docs/spec/editor/tileset-curation.md#legacy-operations";
const GPH_SECTION = "docs/spec/editor/tileset-curation.md#single-tile-files";
const MAX_TILES = 32_767;

export interface LegacyCurationError extends FormatError {
  readonly donorPath: string | null;
  /** One-based index in the actual donor set, or 1 for the sole GPH tile. */
  readonly donorIndex: number | null;
}

type LegacyResult<T> = Result<T, LegacyCurationError>;

function ok<T>(value: T): LegacyResult<T> {
  return { ok: true, value, warnings: [] };
}

function err<T = never>(error: FormatError & { readonly donorPath?: string | null; readonly donorIndex?: number | null }): LegacyResult<T> {
  const curationError = error as Partial<LegacyCurationError>;
  return {
    ok: false,
    error: {
      ...error,
      donorPath: curationError.donorPath ?? null,
      donorIndex: curationError.donorIndex ?? null,
    },
  };
}

/** Opaque immutable staged set. Pixel storage and source bytes remain private to this module. */
export interface LegacyTilesetDraft {
  readonly path: string;
  readonly version: 20 | 30;
  readonly detail: number;
  readonly tileCount: number;
  readonly changed: boolean;
}

export interface LegacyGphDonor {
  readonly path: string;
  readonly bytes: Uint8Array;
}

interface DraftState {
  readonly originalBytes: Uint8Array;
  readonly model: Tileset;
  readonly changed: boolean;
}

const states = new WeakMap<LegacyTilesetDraft, DraftState>();
// An operation carries the immutable block object forward; copies get their own block identity.
const tileOrigins = new WeakMap<TilesetTile, number | string>();

function withOrigin(tile: TilesetTile, origin: number | string): TilesetTile {
  tileOrigins.set(tile, origin);
  return tile;
}

/** Exact draft provenance, independent of pixel equality. */
export function legacyCurationOrder(draft: LegacyTilesetDraft): readonly string[] {
  const state = stateOf(draft)!;
  return state.model.tiles.map((tile, index) => {
    const origin = tileOrigins.get(tile)!;
    return `${typeof origin === "number" ? `Former tile ${origin}` : origin} → slot ${index + 1}`;
  });
}

function failure<T = never>(
  path: string,
  message: string,
  offset = 0,
  donorPath: string | null = null,
  donorIndex: number | null = null,
  section = SECTION,
): LegacyResult<T> {
  return err({ path, message, offset, section, donorPath, donorIndex });
}

function stateOf(draft: LegacyTilesetDraft): DraftState | null {
  return states.get(draft) ?? null;
}

function makeDraft(path: string, state: DraftState): LegacyTilesetDraft {
  const draft = Object.freeze({
    path,
    version: state.model.version,
    detail: state.model.detail.code,
    tileCount: state.model.tiles.length,
    changed: state.changed,
  });
  states.set(draft, state);
  return draft;
}

function isAsciiEqual(a: string, b: string): boolean {
  const fold = (value: string): string => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return fold(a) === fold(b);
}

function extension(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const dot = path.lastIndexOf(".");
  return dot > slash ? path.slice(dot) : "";
}

function validateSetPath(path: string, model: Tileset): LegacyCurationError | null {
  const ext = extension(path);
  if (isAsciiEqual(ext, ".tst")) {
    if (model.version !== 20) return { path, offset: 0, section: SECTION, message: `.tst requires tileset version 20, not ${model.version}`, donorPath: null, donorIndex: null };
    if (model.detail.code < 1 || model.detail.code > 6) return { path, offset: 4, section: SECTION, message: `.tst requires detail 1–6, not ${model.detail.code}`, donorPath: null, donorIndex: null };
    return null;
  }
  if (isAsciiEqual(ext, ".iso")) {
    if (model.version !== 30) return { path, offset: 0, section: SECTION, message: `.iso requires tileset version 30, not ${model.version}`, donorPath: null, donorIndex: null };
    if (model.detail.code !== 150) return { path, offset: 4, section: SECTION, message: `.iso requires detail 150, not ${model.detail.code}`, donorPath: null, donorIndex: null };
    return null;
  }
  return { path, offset: 0, section: SECTION, message: `unsupported tileset extension "${ext}": expected .tst or .iso`, donorPath: null, donorIndex: null };
}

/** Open and validate a saved legacy set without changing its input bytes. */
export function openLegacyTilesetDraft(path: string, bytes: Uint8Array): LegacyResult<LegacyTilesetDraft> {
  const originalBytes = bytes.slice();
  const parsed = readTileset(originalBytes, path);
  if (!parsed.ok) return err({ ...parsed.error, donorPath: null, donorIndex: null, section: parsed.error.section });
  const pathError = validateSetPath(path, parsed.value);
  if (pathError !== null) return err(pathError);
  const model: Tileset = {
    ...parsed.value,
    tiles: parsed.value.tiles.map((tile, index) => withOrigin({ pixels: tile.pixels.slice() }, index + 1)),
    residue: parsed.value.residue.slice(),
  };
  return ok(makeDraft(path, { originalBytes, model, changed: false }));
}

/** Return a detached serialisation; an untouched set returns its exact original bytes. */
export function writeLegacyTilesetDraft(draft: LegacyTilesetDraft): LegacyResult<Uint8Array> {
  const state = stateOf(draft);
  if (state === null) return failure(draft.path, "unknown legacy tileset draft");
  if (!state.changed) return ok(state.originalBytes.slice());
  const encoded = writeTileset(state.model);
  return encoded.ok ? ok(encoded.value) : err({ ...encoded.error, donorPath: null, donorIndex: null });
}

/** Return a detached expanded preview for a one-based stored tile index. */
export function legacyTilesetTilePreview(
  draft: LegacyTilesetDraft,
  oneBasedIndex: number,
): LegacyResult<{ readonly width: number; readonly height: number; readonly pixels: Uint8Array }> {
  const state = stateOf(draft);
  if (state === null) return failure(draft.path, "unknown legacy tileset draft");
  if (!Number.isInteger(oneBasedIndex) || oneBasedIndex < 1 || oneBasedIndex > state.model.tiles.length) {
    return failure(draft.path, `tile index ${oneBasedIndex} is out of range`, 6);
  }
  const expanded = expandTileToRgba(state.model, oneBasedIndex - 1);
  if (!expanded.ok) return err({ ...expanded.error, donorPath: null, donorIndex: null });
  const { width, height } = state.model.detail.isometric ? { width: 64, height: 32 } : { width: state.model.detail.size, height: state.model.detail.size };
  return ok({ width, height, pixels: expanded.value.slice() });
}

function validatePosition(path: string, position: number, max: number): LegacyCurationError | null {
  return Number.isInteger(position) && position >= 1 && position <= max
    ? null
    : { path, offset: 2, section: SECTION, message: `position ${position} is out of range (expected 1…${max})`, donorPath: null, donorIndex: null };
}

function changedDraft(path: string, previous: DraftState, model: Tileset): LegacyTilesetDraft {
  return makeDraft(path, { originalBytes: previous.originalBytes, model, changed: true });
}

function transparentTile(model: Tileset): TilesetTile {
  const { size, bytesPerPixel } = model.detail;
  const pixels = new Uint8Array(size * size * bytesPerPixel);
  if (bytesPerPixel === 3) {
    for (let i = 0; i < pixels.length; i += 3) {
      pixels[i] = 0;
      pixels[i + 1] = 1;
      pixels[i + 2] = 2;
    }
  } else {
    pixels.fill(255);
  }
  return { pixels };
}

/** Insert a transparent tile at a one-based position. */
export function insertLegacyBlankTile(target: LegacyTilesetDraft, insertionPosition: number): LegacyResult<LegacyTilesetDraft> {
  const state = stateOf(target);
  if (state === null) return failure(target.path, "unknown legacy tileset draft");
  const placeError = validatePosition(target.path, insertionPosition, state.model.tiles.length + 1);
  if (placeError !== null) return err(placeError);
  if (state.model.tiles.length === MAX_TILES) return failure(target.path, `insertion would exceed the ${MAX_TILES}-tile limit`, 2);
  const tiles = [...state.model.tiles];
  tiles.splice(insertionPosition - 1, 0, withOrigin(transparentTile(state.model), "New blank tile"));
  return ok(changedDraft(target.path, state, { ...state.model, tiles }));
}

/** Delete one tile by its one-based index. */
export function deleteLegacyTile(target: LegacyTilesetDraft, oneBasedIndex: number): LegacyResult<LegacyTilesetDraft> {
  const state = stateOf(target);
  if (state === null) return failure(target.path, "unknown legacy tileset draft");
  if (!Number.isInteger(oneBasedIndex) || oneBasedIndex < 1 || oneBasedIndex > state.model.tiles.length) return failure(target.path, `tile index ${oneBasedIndex} is out of range`, 6);
  const tiles = [...state.model.tiles];
  tiles.splice(oneBasedIndex - 1, 1);
  return ok(changedDraft(target.path, state, { ...state.model, tiles }));
}

/** Move one tile to its one-based final position, preserving all other relative order. */
export function moveLegacyTile(target: LegacyTilesetDraft, oneBasedIndex: number, finalPosition: number): LegacyResult<LegacyTilesetDraft> {
  const state = stateOf(target);
  if (state === null) return failure(target.path, "unknown legacy tileset draft");
  if (!Number.isInteger(oneBasedIndex) || oneBasedIndex < 1 || oneBasedIndex > state.model.tiles.length) return failure(target.path, `tile index ${oneBasedIndex} is out of range`, 6);
  const placeError = validatePosition(target.path, finalPosition, state.model.tiles.length);
  if (placeError !== null) return err(placeError);
  if (oneBasedIndex === finalPosition) return ok(target);
  const tiles = [...state.model.tiles];
  const [tile] = tiles.splice(oneBasedIndex - 1, 1);
  tiles.splice(finalPosition - 1, 0, tile!);
  return ok(changedDraft(target.path, state, { ...state.model, tiles }));
}

/** Remove byte-identical blocks, retaining the first occurrence and original order. */
export function dedupeLegacyTiles(target: LegacyTilesetDraft): LegacyResult<LegacyTilesetDraft> {
  const state = stateOf(target);
  if (state === null) return failure(target.path, "unknown legacy tileset draft");
  const buckets = new Map<number, TilesetTile[]>();
  const tiles: TilesetTile[] = [];
  for (const tile of state.model.tiles) {
    let hash = 2_166_136_261;
    for (const byte of tile.pixels) hash = Math.imul(hash ^ byte, 16_777_619) >>> 0;
    const bucket = buckets.get(hash) ?? [];
    let duplicate = false;
    for (const prior of bucket) {
      let same = prior.pixels.length === tile.pixels.length;
      for (let index = 0; same && index < tile.pixels.length; index += 1) same = prior.pixels[index] === tile.pixels[index];
      if (same) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) {
      bucket.push(tile);
      buckets.set(hash, bucket);
      tiles.push(tile);
    }
  }
  return tiles.length === state.model.tiles.length ? ok(target) : ok(changedDraft(target.path, state, { ...state.model, tiles }));
}

function rgbaForTile(state: DraftState, index: number, donorPath: string, donorIndex: number): LegacyResult<TilesetArtTile> {
  const tile = state.model.tiles[index];
  if (tile === undefined) return failure(donorPath, `donor tile index ${donorIndex} is out of range`, 6, donorPath, donorIndex);
  if (state.model.detail.code === 5) {
    for (const sample of tile.pixels) {
      if (sample > 15 && sample !== 255) return failure(donorPath, `detail-5 tile ${donorIndex} contains illegal palette index ${sample}`, 6, donorPath, donorIndex);
    }
  }
  const result = expandTileToRgba(state.model, index);
  if (!result.ok) return err({ ...result.error, donorPath, donorIndex });
  const width = state.model.detail.isometric ? 64 : state.model.detail.size;
  const height = state.model.detail.isometric ? 32 : state.model.detail.size;
  return ok({ width, height, pixels: Array.from(result.value) });
}
function asRowMajorArtTile(tile: TilesetArtTile): TilesetArtTile {
  const pixels = new Array<number>(tile.pixels.length);
  for (let x = 0; x < tile.width; x += 1) {
    for (let y = 0; y < tile.height; y += 1) {
      const source = (x * tile.height + y) * 4;
      const destination = (y * tile.width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) pixels[destination + channel] = tile.pixels[source + channel] ?? 0;
    }
  }
  return { width: tile.width, height: tile.height, pixels };
}


function encodeRgbaForDetail(
  rgba: Uint8Array,
  width: number,
  height: number,
  detailCode: number,
  destination: string,
  donorPath: string,
  donorIndex: number,
): LegacyResult<TilesetTile> {
  const detail = tilesetDetail(detailCode);
  if (detail === undefined || detail.isometric) return failure(donorPath, `destination ${destination}: unsupported detail ${detailCode}`, 4, donorPath, donorIndex);
  if (width !== detail.size || height !== detail.size) return failure(donorPath, `destination ${destination}: donor is ${width}×${height}, but destination tiles are ${detail.size}×${detail.size}; resize is not permitted`, 4, donorPath, donorIndex);
  const pixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
  const paletteLimit = detail.code === 5 || detail.code === 6 ? 16 : 256;
  for (let i = 0; i < detail.size * detail.size; i += 1) {
    const source = i * 4;
    const r = rgba[source] ?? 0;
    const g = rgba[source + 1] ?? 0;
    const b = rgba[source + 2] ?? 0;
    const alpha = rgba[source + 3] ?? 0;
    const offset = i * detail.bytesPerPixel;
    if (alpha === 0) {
      if (detail.bytesPerPixel === 3) {
        pixels[offset] = 0;
        pixels[offset + 1] = 1;
        pixels[offset + 2] = 2;
      } else pixels[offset] = 255;
      continue;
    }
    if (detail.bytesPerPixel === 3) {
      if (r === 0 && g === 1 && b === 2) return failure(donorPath, `destination ${destination}: donor ${donorPath} tile ${donorIndex} has an opaque pixel matching the destination transparency key`, 6 + i * 3, donorPath, donorIndex);
      pixels[offset] = r;
      pixels[offset + 1] = g;
      pixels[offset + 2] = b;
      continue;
    }
    let match = -1;
    for (let index = 0; index < paletteLimit; index += 1) {
      const palette = index * 3;
      if (DOS_PALETTE[palette] === r && DOS_PALETTE[palette + 1] === g && DOS_PALETTE[palette + 2] === b) {
        match = index;
        break;
      }
    }
    if (match < 0) return failure(donorPath, `destination ${destination}: donor ${donorPath} tile ${donorIndex} contains an opaque colour that detail ${detailCode} cannot represent`, 6 + i, donorPath, donorIndex);
    pixels[offset] = match;
  }
  return ok({ pixels });
}

function convertTransfer(target: DraftState, targetPath: string, donor: DraftState, donorPath: string, donorIndex: number): LegacyResult<TilesetTile> {
  const sourceIndex = donorIndex - 1;
  const sourceTile = donor.model.tiles[sourceIndex];
  if (sourceTile === undefined) return failure(targetPath, `donor tile index ${donorIndex} is out of range`, 6, donorPath, donorIndex);
  const targetIso = target.model.version === 30;
  const donorIso = donor.model.version === 30;
  if (targetIso && donorIso) return ok({ pixels: sourceTile.pixels });
  if (donorIso && !targetIso) return failure(targetPath, `ISO-to-TST transfer is not supported (donor ${donorPath}, tile ${donorIndex})`, 4, donorPath, donorIndex);
  if (!targetIso && !donorIso && donor.model.detail.code === target.model.detail.code) return ok({ pixels: sourceTile.pixels });
  const rgba = rgbaForTile(donor, sourceIndex, donorPath, donorIndex);
  if (!rgba.ok) return err(rgba.error);
  if (targetIso) {
    try {
      return ok(convertTilesetArtTileToIso(asRowMajorArtTile(rgba.value), donor.model.detail.size as 16 | 32, donorIndex - 1));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return failure(donorPath, `destination ${targetPath}: ${message}`, 6, donorPath, donorIndex);
    }
  }
  return encodeRgbaForDetail(new Uint8Array(rgba.value.pixels), rgba.value.width, rgba.value.height, target.model.detail.code, targetPath, donorPath, donorIndex);
}

/** Insert a copy of a donor tile; donor and target remain unchanged. All indices are one-based. */
export function insertLegacyTile(
  target: LegacyTilesetDraft,
  donor: LegacyTilesetDraft,
  donorIndex: number,
  insertionPosition: number,
): LegacyResult<LegacyTilesetDraft> {
  const targetState = stateOf(target);
  const donorState = stateOf(donor);
  if (targetState === null) return failure(target.path, "unknown legacy target draft");
  if (donorState === null) return failure(target.path, "unknown legacy donor draft", 0, donor.path, donorIndex);
  const positionError = validatePosition(target.path, insertionPosition, targetState.model.tiles.length + 1);
  if (positionError !== null) return err(positionError);
  if (!Number.isInteger(donorIndex) || donorIndex < 1 || donorIndex > donorState.model.tiles.length) return failure(target.path, `donor tile index ${donorIndex} is out of range`, 6, donor.path, donorIndex);
  if (targetState.model.tiles.length === MAX_TILES) return failure(target.path, `insertion would exceed the ${MAX_TILES}-tile limit`, 2, donor.path, donorIndex);
  const converted = convertTransfer(targetState, target.path, donorState, donor.path, donorIndex);
  if (!converted.ok) return err(converted.error);
  const tiles = [...targetState.model.tiles];
  const origin = tileOrigins.get(donorState.model.tiles[donorIndex - 1]!)!;
  const source = typeof origin !== "number" ? " (staged)" : origin !== donorIndex ? ` (former tile ${origin})` : "";
  tiles.splice(insertionPosition - 1, 0, withOrigin(converted.value, `Copy of ${donor.path} · tile ${donorIndex}${source}`));
  return ok(changedDraft(target.path, targetState, { ...targetState.model, tiles }));
}

function decodeStrictGph(path: string, bytes: Uint8Array): LegacyResult<SingleTile> {
  const text = decodeCp1252(bytes, 0, bytes.length);
  const rawLines = text.split(/\r\n|\r|\n/);
  const eofLine = rawLines.length + (rawLines.at(-1)!.trim().length > 0 ? 1 : 0);
  const lines = rawLines.flatMap((line, index) => line.trim().length === 0 ? [] : [{ line: line.trim(), number: index + 1 }]);
  const token = (index: number, label: string): LegacyResult<number> => {
    const entry = lines[index];
    if (entry === undefined) return failure(path, `missing ${label} at line ${eofLine}`, eofLine, null, null, GPH_SECTION);
    if (!/^[+-]?\d+$/.test(entry.line)) return failure(path, `invalid integer ${label} "${entry.line}" at line ${entry.number}`, entry.number, null, null, GPH_SECTION);
    const value = Number(entry.line);
    if (!Number.isSafeInteger(value)) return failure(path, `integer ${label} is out of range at line ${entry.number}`, entry.number, null, null, GPH_SECTION);
    return ok(value);
  };
  if (lines[0] === undefined || !isAsciiEqual(lines[0].line, "RPGTLKIT TILE")) return failure(path, "not a version-2 GPH tile", lines[0]?.number ?? 1, null, null, GPH_SECTION);
  const header: number[] = [];
  for (const [index, name] of [[1, "major version"], [2, "minor version"], [3, "detail"], [4, "compression"]] as const) {
    const parsed = token(index, name);
    if (!parsed.ok) return parsed;
    header.push(parsed.value);
  }
  const [major, minor, detail, compression] = header as [number, number, number, number];
  if (major !== 2 || minor !== 0) return failure(path, `unsupported GPH version ${major}.${minor}; expected 2.0`, lines[1]?.number ?? 2, null, null, GPH_SECTION);
  if (detail < 1 || detail > 6) return failure(path, `unsupported GPH detail ${detail}; expected 1–6`, lines[3]?.number ?? 4, null, null, GPH_SECTION);
  if (compression !== 0 && compression !== 1) return failure(path, `unsupported GPH compression ${compression}; expected 0 or 1`, lines[4]?.number ?? 5, null, null, GPH_SECTION);
  const size = detail === 1 || detail === 3 || detail === 5 ? 32 : 16;
  const total = size * size;
  let index = 5;
  const validateSample = (value: number, line: number): LegacyCurationError | null => {
    const trueColor = detail === 1 || detail === 2 || detail === 4 || detail === 6;
    const legal = value === -1 || (trueColor ? value >= 0 && value <= 0xff_ffff : detail === 3 ? value >= 0 && value <= 255 : (value >= 0 && value <= 15) || value === 255);
    return legal ? null : { path, offset: line, section: GPH_SECTION, message: `illegal detail-${detail} sample ${value} at line ${line}`, donorPath: null, donorIndex: null };
  };
  if (compression === 0) {
    const found = lines.length - index;
    if (found !== total) {
      const extra = lines[index + total];
      const line = extra?.number ?? eofLine;
      return failure(path, `expected exactly ${total} samples, found ${found}: ${extra === undefined ? "missing sample at end of input" : "extra sample"} at line ${line}`, line, null, null, GPH_SECTION);
    }
    while (index < lines.length) {
      const parsed = token(index, "pixel sample");
      if (!parsed.ok) return parsed;
      const bad = validateSample(parsed.value, lines[index]!.number);
      if (bad !== null) return err(bad);
      index += 1;
    }
  } else {
    let produced = 0;
    while (produced < total) {
      if (index >= lines.length) return failure(path, `RLE stream ended after ${produced} of ${total} samples at line ${eofLine}`, eofLine, null, null, GPH_SECTION);
      const countEntry = lines[index]!;
      const countResult = token(index, "RLE count");
      if (!countResult.ok) return countResult;
      const count = countResult.value;
      index += 1;
      if (count < 1 || count > total - produced) return failure(path, `RLE count ${count} at line ${countEntry.number} is outside the remaining ${total - produced} samples`, countEntry.number, null, null, GPH_SECTION);
      const valueEntry = lines[index];
      if (valueEntry === undefined) return failure(path, `missing RLE value after line ${countEntry.number} at end of input at line ${eofLine}`, eofLine, null, null, GPH_SECTION);
      const valueResult = token(index, "RLE value");
      if (!valueResult.ok) return valueResult;
      const bad = validateSample(valueResult.value, valueEntry.number);
      if (bad !== null) return err(bad);
      index += 1;
      produced += count;
    }
    if (index !== lines.length) return failure(path, `extra GPH token at line ${lines[index]!.number} after ${total} samples`, lines[index]!.number, null, null, GPH_SECTION);
  }
  const parsed = readSingleTile(bytes, path);
  return parsed.ok ? ok(parsed.value) : err(parsed.error);
}

/** Strict authoring decode shared by GPH import and repair; runtime compatibility is unchanged. */
export function readCurationGph(bytes: Uint8Array, path: string): PlatformResult<SingleTile> {
  const parsed = decodeStrictGph(path, bytes);
  return parsed.ok ? platformOk(parsed.value) : platformError("invalid-request", `${path}: ${parsed.error.message}`);
}

function convertGphDonor(target: DraftState, targetPath: string, donor: LegacyGphDonor): LegacyResult<TilesetTile> {
  if (!isAsciiEqual(extension(donor.path), ".gph")) return failure(donor.path, `unsupported single-tile extension "${extension(donor.path)}": expected .gph`, 0, donor.path, 1, GPH_SECTION);
  const parsed = decodeStrictGph(donor.path, donor.bytes);
  if (!parsed.ok) return err({ ...parsed.error, donorPath: donor.path, donorIndex: 1 });
  const rgba = expandSingleTileToRgba(parsed.value);
  if (!rgba.ok) return err({ ...rgba.error, donorPath: donor.path, donorIndex: 1 });
  const tile: TilesetArtTile = { width: parsed.value.width, height: parsed.value.height, pixels: Array.from(rgba.value) };
  if (target.model.version === 30) {
    try {
      return ok(convertTilesetArtTileToIso(asRowMajorArtTile(tile), tile.width as 16 | 32, 0));
    } catch (cause) {
      return failure(targetPath, cause instanceof Error ? cause.message : String(cause), 6, donor.path, 1);
    }
  }
  return encodeRgbaForDetail(new Uint8Array(tile.pixels), tile.width, tile.height, target.model.detail.code, targetPath, donor.path, 1);
}

/** Strict, all-or-nothing GPH batch import in the listed order. */
export function importLegacyGphBatch(
  target: LegacyTilesetDraft,
  donors: readonly LegacyGphDonor[],
  insertionPosition: number,
): LegacyResult<LegacyTilesetDraft> {
  const state = stateOf(target);
  if (state === null) return failure(target.path, "unknown legacy target draft");
  const placeError = validatePosition(target.path, insertionPosition, state.model.tiles.length + 1);
  if (placeError !== null) return err(placeError);
  if (donors.length === 0) return failure(target.path, "GPH wildcard matched no files", 0, null, null, GPH_SECTION);
  if (state.model.tiles.length + donors.length > MAX_TILES) return failure(target.path, `batch would exceed the ${MAX_TILES}-tile limit`, 2, donors[0]!.path, 1);
  const converted: TilesetTile[] = [];
  for (const donor of donors) {
    const tile = convertGphDonor(state, target.path, donor);
    if (!tile.ok) return err(tile.error);
    converted.push(withOrigin(tile.value, `Imported from ${donor.path}`));
  }
  const tiles = [...state.model.tiles];
  tiles.splice(insertionPosition - 1, 0, ...converted);
  return ok(changedDraft(target.path, state, { ...state.model, tiles }));
}

function foldAscii(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

function normalizeReference(path: string): string {
  return path.replace(/\\/g, "/");
}

/** Match normalized path references with ASCII-insensitive *, ? and literal matching; * also spans separators. */
export function matchLegacyGphReferences(references: readonly string[], wildcard: string): string[] {
  const pattern = foldAscii(normalizeReference(wildcard));
  let expression = "^";
  for (const character of pattern) {
    if (character === "*") expression += "[\\s\\S]*";
    else if (character === "?") expression += "[\\s\\S]";
    else expression += character.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
  }
  const matcher = new RegExp(`${expression}$`, "u");
  return references.map(normalizeReference).filter((reference) => matcher.test(foldAscii(reference))).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

/** Export a stored TST tile as a compressed true-colour GPH v2 file. */
export function exportLegacyGph(draft: LegacyTilesetDraft, oneBasedIndex: number): LegacyResult<string> {
  const state = stateOf(draft);
  if (state === null) return failure(draft.path, "unknown legacy tileset draft", 0, null, null, GPH_SECTION);
  if (state.model.version !== 20) return failure(draft.path, "ISO-to-GPH export is not supported", 0, null, null, GPH_SECTION);
  if (!Number.isInteger(oneBasedIndex) || oneBasedIndex < 1 || oneBasedIndex > state.model.tiles.length) return failure(draft.path, `tile index ${oneBasedIndex} is out of range`, 6, null, null, GPH_SECTION);
  const expanded = expandTileToRgba(state.model, oneBasedIndex - 1);
  if (!expanded.ok) return err({ ...expanded.error, donorPath: null, donorIndex: null, section: GPH_SECTION });
  const size = state.model.detail.size;
  const pixels: number[] = [];
  for (let i = 0; i < size * size; i += 1) {
    const offset = i * 4;
    if (expanded.value[offset + 3] === 0) pixels.push(-1);
    else pixels.push((expanded.value[offset] ?? 0) + 256 * (expanded.value[offset + 1] ?? 0) + 65_536 * (expanded.value[offset + 2] ?? 0));
  }
  const model: SingleTile = {
    magic: "RPGTLKIT TILE",
    major: 2,
    minor: 0,
    detail: size === 16 ? 2 : 1,
    compression: 1,
    width: size,
    height: size,
    pixels,
  };
  return ok(writeSingleTile(model));
}
