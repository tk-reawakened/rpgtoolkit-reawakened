import { isInsideIsoDiamond, tilesetDetail, writeTileset, type TilesetTile } from "@tk-reawakened/core";
import type { TilesetArtSnapshot, TilesetArtTile } from "./tileset-art-document.ts";

function writeTransparent(pixel: Uint8Array): void {
  pixel[0] = 0;
  pixel[1] = 1;
  pixel[2] = 2;
  pixel[3] = 0;
}

function writeDiagonalPixel(tile: TilesetArtTile, size: 16 | 32, n: number, x: number, pixel: Uint8Array): void {
  const first = Math.max(0, n - 31);
  const last = Math.min(31, n);
  const relative = x + n - 31;
  let u: number;
  let part: 0 | 1 | 2;
  if ((relative & 1) === 0) {
    u = relative / 2;
    part = 0;
  } else {
    u = (relative - 1) / 2;
    part = 1;
  }
  if (u < first || u > last) {
    if (last < first || relative !== 2 * last + 2) {
      writeTransparent(pixel);
      return;
    }
    u = last;
    part = 2;
  }

  const v = n - u;
  const sourceX = size === 16 ? Math.floor(u / 2) : u;
  const sourceY = size === 16 ? Math.floor(v / 2) : v;
  const primaryOffset = (sourceY * size + sourceX) * 4;
  if (tile.pixels[primaryOffset + 3] === 0) {
    writeTransparent(pixel);
    return;
  }
  const companionX = u + 1;
  const companionSourceX = size === 16 ? Math.floor(companionX / 2) : companionX;
  const companionOffset = (sourceY * size + companionSourceX) * 4;
  const companionTransparent = u === 31 || tile.pixels[companionOffset + 3] === 0;
  if (companionTransparent) {
    pixel[0] = tile.pixels[primaryOffset]!;
    pixel[1] = tile.pixels[primaryOffset + 1]!;
    pixel[2] = tile.pixels[primaryOffset + 2]!;
    pixel[3] = 255;
    return;
  }
  for (let channel = 0; channel < 3; channel += 1) {
    const primary = tile.pixels[primaryOffset + channel]!;
    const companion = tile.pixels[companionOffset + channel]!;
    const difference = Math.trunc((companion - primary) / 4);
    const half = Math.floor(difference / 2);
    pixel[channel] = part === 0 ? primary + half : part === 1 ? primary + 2 * difference + half : primary + 4 * difference;
  }
  pixel[3] = 255;
}

/** Convert one already-expanded source tile into the stored ISO diamond. */
export function convertTilesetArtTileToIso(tile: TilesetArtTile, size: 16 | 32, tileIndex: number): TilesetTile {
  if (tile.width !== size || tile.height !== size || tile.pixels.length !== size * size * 4) {
    throw new Error(`The tile must contain exactly ${size}×${size} RGBA pixels.`);
  }
  const pixels = new Uint8Array(32 * 32 * 3);
  const upper = new Uint8Array(4);
  const lower = new Uint8Array(4);
  let stored = 0;
  for (let x = 0; x < 64; x += 1) {
    for (let y = 0; y < 32; y += 1) {
      if (!isInsideIsoDiamond(x, y)) continue;
      writeDiagonalPixel(tile, size, 2 * y, x, upper);
      writeDiagonalPixel(tile, size, 2 * y + 1, x, lower);
      let red = 0;
      let green = 1;
      let blue = 2;
      let alpha = 0;
      if (upper[3] !== 0) {
        alpha = 255;
        if (lower[3] === 0) {
          red = upper[0]!;
          green = upper[1]!;
          blue = upper[2]!;
        } else {
          red = Math.floor((upper[0]! + lower[0]!) / 2);
          green = Math.floor((upper[1]! + lower[1]!) / 2);
          blue = Math.floor((upper[2]! + lower[2]!) / 2);
        }
      }
      if (alpha !== 0 && red === 0 && green === 1 && blue === 2) {
        throw new Error(`Tile ${tileIndex + 1} has an opaque ISO pixel matching the (0,1,2) transparency key; conversion cannot preserve its coverage.`);
      }
      const offset = stored * 3;
      pixels[offset] = red;
      pixels[offset + 1] = green;
      pixels[offset + 2] = blue;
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
  const tiles = snapshot.tiles.map((tile, index) => convertTilesetArtTileToIso(tile, snapshot.tileSize, index));
  const encoded = writeTileset({ version: 30, detail, tiles, residue: new Uint8Array() });
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
}
