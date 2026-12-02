import { isInsideIsoDiamond, tilesetDetail, writeTileset, type TilesetTile } from "@tk-reawakened/core";
import type { TilesetArtSnapshot, TilesetArtTile } from "./tileset-art-document.ts";

const TRANSPARENT: readonly [number, number, number, number] = [0, 1, 2, 0];

type Rgba = readonly [number, number, number, number];

function sourcePixel(tile: TilesetArtTile, size: 16 | 32, x: number, y: number): Rgba {
  const sourceX = size === 16 ? Math.floor(x / 2) : x;
  const sourceY = size === 16 ? Math.floor(y / 2) : y;
  const offset = (sourceY * size + sourceX) * 4;
  const alpha = tile.pixels[offset + 3]!;
  return alpha === 0
    ? TRANSPARENT
    : [tile.pixels[offset]!, tile.pixels[offset + 1]!, tile.pixels[offset + 2]!, 255];
}

function interpolate(primary: Rgba, companion: Rgba): readonly [Rgba, Rgba, Rgba] {
  if (primary[3] === 0) return [TRANSPARENT, TRANSPARENT, TRANSPARENT];
  if (companion[3] === 0) return [primary, primary, primary];
  const delta = (channel: number): number => Math.trunc((companion[channel]! - primary[channel]!) / 4);
  const near: Rgba = [0, 1, 2, 255];
  const far: Rgba = [0, 1, 2, 255];
  const end: Rgba = [0, 1, 2, 255];
  const nearValues = near as [number, number, number, number];
  const farValues = far as [number, number, number, number];
  const endValues = end as [number, number, number, number];
  for (let channel = 0; channel < 3; channel += 1) {
    const difference = delta(channel);
    const half = Math.floor(difference / 2);
    nearValues[channel] = primary[channel]! + half;
    farValues[channel] = primary[channel]! + 2 * difference + half;
    endValues[channel] = primary[channel]! + 4 * difference;
  }
  return [near, far, end];
}

function diagonal(tile: TilesetArtTile, size: 16 | 32, n: number): readonly Rgba[] {
  const row = new Array<Rgba>(64).fill(TRANSPARENT);
  const first = Math.max(0, n - 31);
  const last = Math.min(31, n);
  for (let u = first; u <= last; u += 1) {
    const v = n - u;
    const primary = sourcePixel(tile, size, u, v);
    const companion = u === 31 ? TRANSPARENT : sourcePixel(tile, size, u + 1, v);
    const [near, far, endpoint] = interpolate(primary, companion);
    const position = 31 + 2 * u - n;
    row[position] = near;
    row[position + 1] = far;
    if (u === last) row[position + 2] = endpoint;
  }
  return row;
}

function combine(upper: Rgba, lower: Rgba): Rgba {
  if (upper[3] === 0) return TRANSPARENT;
  if (lower[3] === 0) return upper;
  return [
    Math.floor((upper[0] + lower[0]) / 2),
    Math.floor((upper[1] + lower[1]) / 2),
    Math.floor((upper[2] + lower[2]) / 2),
    255,
  ];
}

function convertTile(tile: TilesetArtTile, size: 16 | 32): TilesetTile {
  if (tile.width !== size || tile.height !== size || tile.pixels.length !== size * size * 4) {
    throw new Error(`The tile must contain exactly ${size}×${size} RGBA pixels.`);
  }
  const rows: Rgba[][] = [];
  for (let y = 0; y < 32; y += 1) {
    const upper = diagonal(tile, size, 2 * y);
    const lower = diagonal(tile, size, 2 * y + 1);
    rows.push(Array.from({ length: 64 }, (_, x) => combine(upper[x]!, lower[x]!)));
  }

  const pixels = new Uint8Array(32 * 32 * 3);
  let stored = 0;
  for (let x = 0; x < 64; x += 1) {
    for (let y = 0; y < 32; y += 1) {
      if (!isInsideIsoDiamond(x, y)) continue;
      const rgba = rows[y]![x]!;
      if (rgba[3] !== 0 && rgba[0] === 0 && rgba[1] === 1 && rgba[2] === 2) {
        throw new Error("An opaque ISO pixel matches the (0,1,2) transparency key and cannot be represented without losing coverage.");
      }
      const offset = stored * 3;
      pixels[offset] = rgba[3] === 0 ? 0 : rgba[0];
      pixels[offset + 1] = rgba[3] === 0 ? 1 : rgba[1];
      pixels[offset + 2] = rgba[3] === 0 ? 2 : rgba[2];
      stored += 1;
    }
  }
  if (stored !== 1024) throw new Error(`The ISO diamond packed ${stored} pixels instead of 1024.`);
  return { pixels };
}

/** Create existing v30/detail150 bytes from the currently accepted TST artwork without changing its document. */
export function convertTilesetArtToIso(snapshot: Pick<TilesetArtSnapshot, "tileSize" | "tiles">): Uint8Array {
  const detail = tilesetDetail(150);
  if (detail === undefined) throw new Error("The existing ISO tileset detail is unavailable.");
  const tiles = snapshot.tiles.map((tile) => convertTile(tile, snapshot.tileSize));
  const encoded = writeTileset({ version: 30, detail, tiles, residue: new Uint8Array() });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
}
