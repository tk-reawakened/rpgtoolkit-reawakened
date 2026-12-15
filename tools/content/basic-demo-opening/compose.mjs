// Verified library-pack reader and deterministic 32-pixel scene compositor for BASIC DEMO.
// Reads only hash-verified CC0 library packs, decodes PNGs via @tk-reawakened/core, parses .tkrpack/.tkrtle metadata
// via @tk-reawakened/native-data, stamps multi-cell props/buildings with their authored solid and walk-behind geometry,
// and slices boards into compact deduplicated 24-bit RPGToolkit tilesets.

import { join } from "node:path";
import { decodeTexture, tilesetDetail, writeTileset } from "@tk-reawakened/core";
import { readAssetPack, readTile } from "@tk-reawakened/native-data";
import { Canvas, hash01 } from "./canvas.mjs";
import { readContained, sha256, unwrap } from "./fs-safe.mjs";

export const CELL = 32;
/** Transparent key for 24-bit opaque tilesets; compositor snaps exact matches by 1 LSB. */
export const TILE_KEY = [0, 1, 2];

export function createLibraryReader(repoRoot) {
  const manifestCache = new Map();
  const atlasCache = new Map();
  const tileCache = new Map();

  function readManifest(packId) {
    if (manifestCache.has(packId)) return manifestCache.get(packId);
    const dir = join(repoRoot, "content", "library", packId);
    const manifest = JSON.parse(Buffer.from(readContained(dir, "pack.json")).toString("utf8"));
    manifestCache.set(packId, { dir, manifest });
    return { dir, manifest };
  }

  function readLibraryFile(packId, relPath) {
    const { dir, manifest } = readManifest(packId);
    const listed = manifest.files.find((entry) => entry.path === relPath);
    if (!listed) throw new Error(`${packId} manifest does not list ${relPath}`);
    const source = manifest.sources.find((entry) => entry.id === listed.source);
    const licence = manifest.licences.find((entry) => entry.id === source?.licence);
    if (licence?.spdx !== "CC0-1.0") throw new Error(`${packId}/${relPath} is not CC0-1.0 (${licence?.spdx})`);
    const bytes = readContained(dir, `files/${relPath}`);
    if (bytes.byteLength !== listed.bytes) throw new Error(`${packId}/${relPath} byte length mismatch`);
    if (sha256(bytes) !== listed.sha256) throw new Error(`${packId}/${relPath} sha256 mismatch`);
    return { bytes, sha256: listed.sha256, source, licence };
  }

  function loadAtlas(packId, pngRelPath) {
    const key = `${packId}:${pngRelPath}`;
    if (atlasCache.has(key)) return atlasCache.get(key);
    const { bytes } = readLibraryFile(packId, pngRelPath);
    const decoded = unwrap(decodeTexture(bytes, pngRelPath), `${packId}/${pngRelPath}`);
    atlasCache.set(key, decoded);
    return decoded;
  }

  function loadPack(packId, tkrpackRelPath) {
    const { bytes } = readLibraryFile(packId, tkrpackRelPath);
    const parsed = readAssetPack(Buffer.from(bytes).toString("utf8"));
    if (!parsed.ok) throw new Error(`${packId}/${tkrpackRelPath}: ${parsed.problems.map((p) => p.message).join("; ")}`);
    const sources = new Map();
    for (const src of parsed.assetPack.sources) sources.set(src.id, loadAtlas(packId, src.file));
    const assetsById = new Map();
    for (const asset of parsed.assetPack.assets) assetsById.set(asset.id, asset);
    return { packId, assetPack: parsed.assetPack, sources, assetsById };
  }

  function loadTileRect(packId, tkrtleRelPath) {
    const key = `${packId}:${tkrtleRelPath}`;
    if (tileCache.has(key)) return tileCache.get(key);
    const { bytes } = readLibraryFile(packId, tkrtleRelPath);
    const parsed = readTile(Buffer.from(bytes).toString("utf8"));
    if (!parsed.ok) throw new Error(`${packId}/${tkrtleRelPath}: ${parsed.problems.map((p) => p.message).join("; ")}`);
    const sample = parsed.tile.visual.sample;
    if (!sample) throw new Error(`${packId}/${tkrtleRelPath} has no visual.sample`);
    const atlas = loadAtlas(packId, sample.file);
    const result = { atlas, rect: sample.rect };
    tileCache.set(key, result);
    return result;
  }

  return { readLibraryFile, loadAtlas, loadPack, loadTileRect };
}

/** Alpha-blend a source rectangle from an RGBA atlas onto an opaque RGBA Canvas. */
export function blitRegion(canvas, atlas, [sx, sy, sw, sh], dx, dy) {
  for (let row = 0; row < sh; row += 1) {
    const py = dy + row;
    if (py < 0 || py >= canvas.height) continue;
    const srcRow = sy + row;
    if (srcRow < 0 || srcRow >= atlas.h) continue;
    for (let col = 0; col < sw; col += 1) {
      const px = dx + col;
      if (px < 0 || px >= canvas.width) continue;
      const srcCol = sx + col;
      if (srcCol < 0 || srcCol >= atlas.w) continue;
      const si = (srcRow * atlas.w + srcCol) * 4;
      const sa = atlas.rgba[si + 3];
      if (sa === 0) continue;
      const sr = atlas.rgba[si];
      const sg = atlas.rgba[si + 1];
      const sb = atlas.rgba[si + 2];
      if (sa === 255) {
        canvas.set(px, py, [sr, sg, sb, 255]);
      } else {
        const [dr, dg, db] = canvas.get(px, py);
        const inv = 255 - sa;
        const r = Math.round((sr * sa + dr * inv) / 255);
        const g = Math.round((sg * sa + dg * inv) / 255);
        const b = Math.round((sb * sa + db * inv) / 255);
        canvas.set(px, py, [r, g, b, 255]);
      }
    }
  }
}

/** Stamp a `.tkrpack` asset at world bottom-center `(anchorX, anchorY)`, translating solid and under polygons. */
export function stampAsset(canvas, packData, assetId, anchorX, anchorY, solidsOut = null, undersOut = null, options = {}) {
  const asset = packData.assetsById.get(assetId);
  if (!asset) throw new Error(`unknown asset "${assetId}" in ${packData.packId}`);
  const originX = anchorX - asset.anchor.x;
  const originY = anchorY - asset.anchor.y;
  for (const visual of asset.visuals) {
    const atlas = packData.sources.get(visual.source);
    if (!atlas) throw new Error(`missing atlas "${visual.source}" for ${assetId}`);
    blitRegion(canvas, atlas, visual.rect, originX, originY);
  }
  const translate = (points) => points.map(([x, y]) => ({ x: anchorX + x, y: anchorY + y }));
  if (solidsOut && options.solid !== false) {
    for (const poly of asset.solid ?? []) {
      solidsOut.push([`${assetId} ${poly.label}`, translate(poly.points)]);
    }
  }
  if (undersOut && options.under !== false) {
    for (const poly of asset.under ?? []) {
      undersOut.push([`${assetId} ${poly.label}`, translate(poly.points), poly.attributes ?? 4]);
    }
  }
  return asset;
}

/** Paint a 32x32 tile cell at grid `(tx, ty)` (0-based) from a loaded tile sample `{ atlas, rect }`. */
export function paintTileCell(canvas, tileSample, tx, ty) {
  blitRegion(canvas, tileSample.atlas, tileSample.rect, tx * CELL, ty * CELL);
}

/** Paint an outdoor terrain grid (`rows[ty][tx]` in `"grass" | "dirt" | "paving" | "asphalt"`) using `terrain-outdoor` tiles. */
export function paintOutdoorGrid(canvas, grid, reader, seed = 1) {
  const rows = grid.length;
  const cols = grid[0].length;
  const baseTiles = {
    grass: [reader.loadTileRect("terrain-outdoor", "Tiles/library/scenery/terrain-outdoor/grass-1.tkrtle")],
    dirt: [reader.loadTileRect("terrain-outdoor", "Tiles/library/scenery/terrain-outdoor/dirt-1.tkrtle")],
    paving: [reader.loadTileRect("terrain-outdoor", "Tiles/library/scenery/terrain-outdoor/paving-1.tkrtle")],
    asphalt: [reader.loadTileRect("terrain-outdoor", "Tiles/library/scenery/terrain-outdoor/asphalt-1.tkrtle")],
  };

  const at = (tx, ty) => {
    if (tx < 0) return grid[Math.max(0, Math.min(rows - 1, ty))][0];
    if (tx >= cols) return grid[Math.max(0, Math.min(rows - 1, ty))][cols - 1];
    if (ty < 0) return grid[0][tx];
    if (ty >= rows) return grid[rows - 1][tx];
    return grid[ty][tx];
  };

  const sameOrRoad = (tx, ty, kind) => at(tx, ty) === kind;

  for (let ty = 0; ty < rows; ty += 1) {
    for (let tx = 0; tx < cols; tx += 1) {
      const kind = grid[ty][tx];
      if (kind === "dirt" || kind === "paving") {
        const n = sameOrRoad(tx, ty - 1, kind) ? 1 : 0;
        const e = sameOrRoad(tx + 1, ty, kind) ? 1 : 0;
        const s = sameOrRoad(tx, ty + 1, kind) ? 1 : 0;
        const w = sameOrRoad(tx - 1, ty, kind) ? 1 : 0;
        const needTransition = (n + e + s + w < 4) ||
          (n && e && !sameOrRoad(tx + 1, ty - 1, kind)) ||
          (s && e && !sameOrRoad(tx + 1, ty + 1, kind)) ||
          (s && w && !sameOrRoad(tx - 1, ty + 1, kind)) ||
          (n && w && !sameOrRoad(tx - 1, ty - 1, kind));
        if (needTransition) {
          const corners = [];
          if (n && e) corners.push(`ne${sameOrRoad(tx + 1, ty - 1, kind) ? 1 : 0}`);
          if (s && e) corners.push(`se${sameOrRoad(tx + 1, ty + 1, kind) ? 1 : 0}`);
          if (s && w) corners.push(`sw${sameOrRoad(tx - 1, ty + 1, kind) ? 1 : 0}`);
          if (n && w) corners.push(`nw${sameOrRoad(tx - 1, ty - 1, kind) ? 1 : 0}`);
          const suffix = corners.length > 0 ? `-${corners.join("-")}` : "";
          const name = `${kind}-on-grass-n${n}e${e}s${s}w${w}${suffix}.tkrtle`;
          // Paint grass first beneath alpha transition, then overlay transition tile.
          const grassPick = baseTiles.grass[Math.floor(hash01(tx, ty, seed) * baseTiles.grass.length)];
          paintTileCell(canvas, grassPick, tx, ty);
          const trans = reader.loadTileRect("terrain-outdoor", `Tiles/library/scenery/terrain-outdoor/${name}`);
          paintTileCell(canvas, trans, tx, ty);
          continue;
        }
      }
      const pool = baseTiles[kind];
      const idx = Math.floor(hash01(tx, ty, seed) * pool.length);
      paintTileCell(canvas, pool[idx], tx, ty);
    }
  }
}

/**
 * Slice one or more opaque RGBA canvases into a single deduplicated 24-bit `.tst` tileset (`docs/spec/formats/tiles.md`).
 * Returns `{ bytes, grids: Map<name, number[]>, count }`.
 */
export function sliceBoardsToTileset(entries) {
  const detail = tilesetDetail(1);
  const unique = new Map();
  const tiles = [];
  const grids = new Map();
  for (const { name, canvas } of entries) {
    if (canvas.width % CELL !== 0 || canvas.height % CELL !== 0) {
      throw new Error(`board ${name} dimensions (${canvas.width}x${canvas.height}) must be multiples of ${CELL}`);
    }
    const cols = canvas.width / CELL;
    const rows = canvas.height / CELL;
    const grid = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const pixels = new Uint8Array(CELL * CELL * 3);
        for (let x = 0; x < CELL; x += 1) {
          for (let y = 0; y < CELL; y += 1) {
            let [r, g, b, a] = canvas.get(col * CELL + x, row * CELL + y);
            if (a !== 255) throw new Error(`${name} cell ${col},${row} pixel ${x},${y} is not opaque (a=${a})`);
            if (r === TILE_KEY[0] && g === TILE_KEY[1] && b === TILE_KEY[2]) b = TILE_KEY[2] + 1;
            pixels.set([r, g, b], (x * CELL + y) * 3);
          }
        }
        const key = Buffer.from(pixels).toString("base64");
        if (!unique.has(key)) {
          unique.set(key, tiles.length + 1);
          tiles.push({ pixels });
        }
        grid.push(unique.get(key));
      }
    }
    grids.set(name, grid);
  }
  return {
    bytes: unwrap(writeTileset({ version: 20, detail, tiles, residue: new Uint8Array() }), "tileset"),
    grids,
    count: tiles.length,
  };
}

/** Create an opaque Canvas prefilled with a solid RGBA colour. */
export function createSolidCanvas(width, height, [r, g, b, a = 255]) {
  const canvas = new Canvas(width, height);
  canvas.rect(0, 0, width, height, [r, g, b, a]);
  return canvas;
}
