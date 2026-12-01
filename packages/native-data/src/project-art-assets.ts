/**
 * Project-level checks of the art a tileset, asset pack, or artwork source names: each source image must exist,
 * and every source cell or crop the document uses must lie inside the image's real size.
 * The module is pure: the host decodes images and supplies their dimensions through `lookup`
 * (`null` for a missing or unreadable image). Documents that cannot be read are skipped here;
 * `checkDocuments` already reports them.
 */

import { readAssetPack } from "./asset-pack.ts";
import type { NativeArtReport } from "./check.ts";
import type { DocumentInput } from "./document.ts";
import { compareText, foldId } from "./fold.ts";
import { artworkSourceReferences, readArtworkSource, type ArtworkSource, type ArtworkSourceReference } from "./artwork-source.ts";
import { extensionOf, lookupExtension } from "./registry.ts";
import { readTile, type NativeTileSample } from "./tile.ts";
import { readTileset, tilesetCellBounds, tilesetCellReferences } from "./tileset.ts";

export type ImageSize = {
  readonly width: number;
  readonly height: number;
  readonly encodedBytes?: number;
  readonly issue?: string;
  /**
   * The expensive read behind a cheap metadata lookup: hashing, canonical chunk
   * checks and decoding. A lookup may omit it, in which case the size already is
   * final. Artwork verification waits until aggregate bounds have accepted the
   * closure, so an over-limit closure is refused before any member is read whole.
   */
  readonly verify?: () => ImageSize | null;
};

type Lookup = (path: string) => ImageSize | null;

/**
 * Check the source files and source regions of every tileset and asset pack among `inputs`
 * against the image sizes `lookup` supplies. A lookup may return cheap preflight metadata with a
 * `verify` step: artwork references are verified only after their aggregate closure is accepted,
 * while a refused closure is reported without reading its payloads or rasters whole. Reports are
 * ordered by document path, then by position in the document, followed by closure and verification
 * reports for the artwork sources.
 */
export function checkProjectArtAssets(inputs: readonly DocumentInput[], lookup: Lookup): NativeArtReport[] {
  const sizes = new Map<string, ImageSize | null>();
  const sizeOf = (file: string): ImageSize | null => {
    if (!sizes.has(file)) sizes.set(file, lookup(file));
    return sizes.get(file) ?? null;
  };
  const verified = new Map<string, ImageSize | null>();
  const verifyOf = (file: string): ImageSize | null => {
    if (!verified.has(file)) {
      const size = sizeOf(file);
      verified.set(file, size === null || size.issue !== undefined || size.verify === undefined ? size : size.verify());
    }
    return verified.get(file) ?? null;
  };

  const reports: NativeArtReport[] = [];
  const artworkSources = new Map<string, ArtworkSourceCheck>();
  const ordered = [...inputs].sort((left, right) => compareText(left.path, right.path));
  for (const input of ordered) {
    if (!("text" in input)) continue;
    const contract = lookupExtension(extensionOf(input.path) ?? "")?.contract;
    if (contract === "tileset") checkTilesetArt(input.path, input.text, verifyOf, reports);
    else if (contract === "tile") checkTileArt(input.path, input.text, verifyOf, reports);
    else if (contract === "asset-pack") checkAssetPackArt(input.path, input.text, verifyOf, reports);
    else if (contract === "artwork-source") {
      const artwork = checkArtworkSourceArt(input.path, input.text, sizeOf, reports);
      if (artwork !== null) artworkSources.set(pathKey(input.path), artwork);
    }
  }
  const refused = checkArtworkDependencyBounds(artworkSources, sizeOf, reports);
  for (const [key, artwork] of artworkSources) {
    if (refused.has(key)) continue;
    verifyArtworkSourceArt(artwork.path, artwork.deferred, verifyOf, reports);
  }
  checkObservedArtworkDependencyBounds(artworkSources, verified, refused, reports);
  return reports;
}

function missing(path: string, field: string, file: string): NativeArtReport {
  return { class: "native-art", path, field, message: `source image ${file} is missing or unreadable`, line: null };
}

/** A tile's ordinary raster samples: each file must exist and contain the authored rectangle. */
function checkTileArt(path: string, text: string, sizeOf: Lookup, reports: NativeArtReport[]): void {
  const result = readTile(text);
  if (!result.ok) return;
  const { tile } = result;
  const samples: { readonly sample: NativeTileSample; readonly field: string }[] =
    tile.visual.sample !== undefined
      ? [{ sample: tile.visual.sample, field: "visual.sample" }]
      : tile.visual.cels.map((cel, index) => ({ sample: cel.sample, field: `visual.cels[${index}].sample` }));
  for (const { sample, field } of samples) {
    if (!("file" in sample)) continue;
    const size = sizeOf(sample.file);
    if (size === null) {
      reports.push(missing(path, `${field}.file`, sample.file));
      continue;
    }
    if (size.issue !== undefined) {
      reports.push({ class: "native-art", path, field: `${field}.file`, message: size.issue, line: null });
      continue;
    }
    const [x, y, width, height] = sample.rect;
    if (x + width > size.width || y + height > size.height) {
      reports.push({
        class: "native-art",
        path,
        field: `${field}.rect`,
        message: `rectangle [${x}, ${y}, ${width}, ${height}] is outside ${sample.file}: its ${size.width}x${size.height} pixels do not contain it`,
        line: null,
      });
    }
  }
}

function checkTilesetArt(path: string, text: string, sizeOf: Lookup, reports: NativeArtReport[]): void {
  const result = readTileset(text);
  if (!result.ok) return;
  const { tileset } = result;

  tileset.sources?.forEach((source, index) => {
    const size = sizeOf(source.file);
    if (size === null) reports.push(missing(path, `sources[${index}].file`, source.file));
    else if (size.issue !== undefined) reports.push({ class: "native-art", path, field: `sources[${index}].file`, message: size.issue, line: null });
  });

  for (const reference of tilesetCellReferences(tileset)) {
    const source = tileset.sources?.find((candidate) => candidate.id === reference.source);
    if (source === undefined) continue;
    const size = sizeOf(source.file);
    if (size === null || size.issue !== undefined) continue;
    const bounds = tilesetCellBounds(source.grid, size.width, size.height);
    const [column, row] = reference.cell;
    if (column >= bounds.columns || row >= bounds.rows) {
      reports.push({
        class: "native-art",
        path,
        field: reference.path,
        message: `cell [${column}, ${row}] of source ${source.id} is outside ${source.file}: ` +
          `its ${size.width}x${size.height} pixels hold ${bounds.columns} columns by ${bounds.rows} rows`,
        line: null,
      });
    }
  }
}

function checkAssetPackArt(path: string, text: string, sizeOf: Lookup, reports: NativeArtReport[]): void {
  const result = readAssetPack(text);
  if (!result.ok) return;
  const { assetPack } = result;

  assetPack.sources.forEach((source, index) => {
    const size = sizeOf(source.file);
    if (size === null) reports.push(missing(path, `sources[${index}].file`, source.file));
    else if (size.issue !== undefined) reports.push({ class: "native-art", path, field: `sources[${index}].file`, message: size.issue, line: null });
  });

  assetPack.assets.forEach((asset, assetIndex) => {
    asset.visuals.forEach((visual, visualIndex) => {
      const source = assetPack.sources.find((candidate) => candidate.id === visual.source);
      if (source === undefined) return;
      const size = sizeOf(source.file);
      if (size === null || size.issue !== undefined) return;
      const [x, y, width, height] = visual.rect;
      if (x < 0 || y < 0 || x + width > size.width || y + height > size.height) {
        reports.push({
          class: "native-art",
          path,
          field: `assets[${assetIndex}].visuals[${visualIndex}].rect`,
          message: `crop [${x}, ${y}, ${width}, ${height}] of asset ${asset.id} is outside ${source.file} (${size.width}x${size.height} pixels)`,
          line: null,
        });
      }
    });
  });
}

type ArtworkSourceCheck = {
  readonly path: string;
  readonly artwork: ArtworkSource;
  /** References whose cheap metadata checks passed; only these are read whole. */
  readonly deferred: readonly ArtworkSourceReference[];
};

function checkArtworkSourceArt(path: string, text: string, sizeOf: Lookup, reports: NativeArtReport[]): ArtworkSourceCheck | null {
  const result = readArtworkSource(text);
  if (!result.ok) return null;
  const { artwork } = result;
  const deferred: ArtworkSourceReference[] = [];
  for (const reference of artworkSourceReferences(artwork)) {
    if (reference.kind === "source") continue;
    const size = sizeOf(reference.path);
    if (size === null) {
      reports.push(missing(path, reference.field, reference.path));
      continue;
    }
    if (size.issue !== undefined) {
      reports.push({ class: "native-art", path, field: reference.field, message: size.issue, line: null });
      continue;
    }
    if (reference.kind === "payload") {
      if (size.encodedBytes === undefined) {
        reports.push({ class: "native-art", path, field: reference.field, message: `cannot verify the encoded size of managed PNG payload ${reference.path}`, line: null });
        continue;
      }
      if (size.encodedBytes > 128 * 1024 * 1024) {
        reports.push({ class: "native-art", path, field: reference.field, message: `managed PNG payload ${reference.path} exceeds 128 MiB`, line: null });
        continue;
      }
    }
    if (reference.kind === "raster") {
      if (size.width > 8192 || size.height > 8192) {
        reports.push({ class: "native-art", path, field: reference.field, message: `raster input ${reference.path} exceeds 8,192 pixels on one dimension`, line: null });
        continue;
      }
      if (size.width * size.height > 16_777_216) {
        reports.push({ class: "native-art", path, field: reference.field, message: `raster input ${reference.path} exceeds 16,777,216 pixels`, line: null });
        continue;
      }
      const rect = reference.rect;
      if (rect !== undefined && (rect[0] < 0 || rect[1] < 0 || rect[0] + rect[2] > size.width || rect[1] + rect[3] > size.height)) {
        reports.push({
          class: "native-art", path, field: reference.field,
          message: `raster rectangle [${rect.join(", ")}] exceeds source image ${reference.path} (${size.width}x${size.height} pixels)`,
          line: null,
        });
        continue;
      }
    }
    deferred.push(reference);
  }
  return { path, artwork, deferred };
}

/** Read accepted references whole and report their canonical, digest and decode problems. */
function verifyArtworkSourceArt(path: string, references: readonly ArtworkSourceReference[], verifyOf: Lookup, reports: NativeArtReport[]): void {
  for (const reference of references) {
    const size = verifyOf(reference.path);
    if (size === null) {
      reports.push(missing(path, reference.field, reference.path));
      continue;
    }
    if (size.issue !== undefined) {
      reports.push({ class: "native-art", path, field: reference.field, message: size.issue, line: null });
    }
  }
}

/** Recheck aggregate raster and payload bounds using the bytes actually verified. */
function checkObservedArtworkDependencyBounds(
  sources: ReadonlyMap<string, ArtworkSourceCheck>,
  verified: ReadonlyMap<string, ImageSize | null>,
  refused: ReadonlySet<string>,
  reports: NativeArtReport[],
): void {
  const actualByPath = new Map<string, ImageSize | null>();
  for (const [path, size] of verified) actualByPath.set(pathKey(path), size);
  for (const [key, root] of sources) {
    if (refused.has(key)) continue;
    const seen = new Set<string>();
    const payloads = new Set<string>();
    const rasters = new Set<string>();
    const pending: { readonly source: ArtworkSourceCheck; readonly frame: string }[] =
      root.artwork.frames.map((frame) => ({ source: root, frame: frame.id }));
    while (pending.length > 0) {
      const current = pending.pop()!;
      const nodeKey = JSON.stringify([pathKey(current.source.path), current.frame]);
      if (seen.has(nodeKey)) continue;
      seen.add(nodeKey);
      const frame = current.source.artwork.frames.find((candidate) => candidate.id === current.frame);
      if (frame === undefined) continue;
      for (const reference of artworkSourceReferences(current.source.artwork).filter((item) => item.ownerFrame === frame.id)) {
        if (reference.kind === "payload") payloads.add(pathKey(reference.path));
        else if (reference.kind === "raster") rasters.add(pathKey(reference.path));
        else {
          const target = sources.get(pathKey(reference.path));
          if (target?.artwork.frames.some((candidate) => candidate.id === reference.frame)) {
            pending.push({ source: target, frame: reference.frame! });
          }
        }
      }
    }
    let payloadBytes = 0;
    for (const key of payloads) {
      const size = actualByPath.get(key);
      if (size !== null && size !== undefined && size.issue === undefined) payloadBytes += size.encodedBytes ?? 0;
    }
    if (payloadBytes > 512 * 1024 * 1024) {
      reports.push({ class: "native-art", path: root.path, field: "frames", message: "sum of unique managed PNG payloads in the dependency closure exceeds 512 MiB", line: null });
    }
    let rasterPixels = 0;
    for (const key of rasters) {
      const size = actualByPath.get(key);
      if (size !== null && size !== undefined && size.issue === undefined) rasterPixels += size.width * size.height;
    }
    if (rasterPixels > 16_777_216) {
      reports.push({ class: "native-art", path: root.path, field: "frames", message: "sum of unique decoded raster inputs in the managed dependency closure exceeds 16,777,216 pixels", line: null });
    }
  }
}

function pathKey(path: string): string {
  return foldId(path.split("/").filter((part) => part !== "" && part !== ".").join("/"));
}

/** Report aggregate bounds for every root source and return the roots that were refused. */
function checkArtworkDependencyBounds(
  sources: ReadonlyMap<string, ArtworkSourceCheck>,
  sizeOf: Lookup,
  reports: NativeArtReport[],
): Set<string> {
  const refused = new Set<string>();
  for (const [key, root] of sources) {
    const seen = new Set<string>();
    const payloads = new Map<string, string>();
    const rasters = new Map<string, string>();
    const pending: { readonly source: ArtworkSourceCheck; readonly frame: string }[] =
      root.artwork.frames.map((frame) => ({ source: root, frame: frame.id }));
    let canvasPixels = 0;
    while (pending.length > 0) {
      const current = pending.pop()!;
      const nodeKey = JSON.stringify([pathKey(current.source.path), current.frame]);
      if (seen.has(nodeKey)) continue;
      seen.add(nodeKey);
      canvasPixels += current.source.artwork.canvas[0] * current.source.artwork.canvas[1];
      const frame = current.source.artwork.frames.find((candidate) => candidate.id === current.frame);
      if (frame === undefined) continue;
      for (const reference of artworkSourceReferences(current.source.artwork).filter((item) => item.ownerFrame === frame.id)) {
        if (reference.kind === "payload") payloads.set(pathKey(reference.path), reference.path);
        else if (reference.kind === "raster") rasters.set(pathKey(reference.path), reference.path);
        else {
          const target = sources.get(pathKey(reference.path));
          if (target?.artwork.frames.some((candidate) => candidate.id === reference.frame)) {
            pending.push({ source: target, frame: reference.frame! });
          }
        }
      }
    }
    let overLimit = false;
    if (canvasPixels > 16_777_216) {
      overLimit = true;
      reports.push({ class: "native-art", path: root.path, field: "frames", message: "sum of frame canvases in the managed dependency closure exceeds 16,777,216 pixels", line: null });
    }
    let rasterPixels = 0;
    for (const file of rasters.values()) {
      const size = sizeOf(file);
      if (size !== null && size.issue === undefined) rasterPixels += size.width * size.height;
    }
    if (rasterPixels > 16_777_216) {
      overLimit = true;
      reports.push({ class: "native-art", path: root.path, field: "frames", message: "sum of unique decoded raster inputs in the managed dependency closure exceeds 16,777,216 pixels", line: null });
    }
    let payloadBytes = 0;
    for (const file of payloads.values()) {
      const size = sizeOf(file);
      if (size !== null && size.issue === undefined && size.encodedBytes !== undefined) payloadBytes += size.encodedBytes;
    }
    if (payloadBytes > 512 * 1024 * 1024) {
      overLimit = true;
      reports.push({ class: "native-art", path: root.path, field: "frames", message: "sum of unique managed PNG payloads in the dependency closure exceeds 512 MiB", line: null });
    }
    if (overLimit) refused.add(key);
  }
  return refused;
}
