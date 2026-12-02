import { deepEqual, equal, throws } from "node:assert/strict";
import { test } from "node:test";
import { expandTileToRgba, readTileset } from "@tk-reawakened/core";
import { convertTilesetArtToIso } from "../src/tileset-art-iso-conversion.ts";
import type { TilesetArtSnapshot } from "../src/tileset-art-document.ts";

function snapshot(pixels: number[], size: 16 | 32 = 32): Pick<TilesetArtSnapshot, "tileSize" | "tiles"> {
  return { tileSize: size, tiles: [{ width: size, height: size, pixels }] };
}

function blank(size: 16 | 32): number[] {
  const pixels = new Array<number>(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 0;
    pixels[i + 1] = 1;
    pixels[i + 2] = 2;
    pixels[i + 3] = 0;
  }
  return pixels;
}

function put(pixels: number[], size: 16 | 32, x: number, y: number, rgba: readonly [number, number, number, number]): void {
  const offset = (y * size + x) * 4;
  for (let channel = 0; channel < 4; channel += 1) pixels[offset + channel] = rgba[channel]!;
}

function openPixels(bytes: Uint8Array): Uint8Array {
  const model = readTileset(bytes);
  if (!model.ok) throw new Error(model.error.message);
  equal(model.value.version, 30);
  equal(model.value.detail.code, 150);
  equal(model.value.tiles.length, 1);
  const expanded = expandTileToRgba(model.value, 0);
  if (!expanded.ok) throw new Error(expanded.error.message);
  return expanded.value;
}

test("permanent ISO conversion matches the hand-derived paired-pixel and half-down oracle after save and reopen", () => {
  const pixels = blank(32);
  put(pixels, 32, 0, 0, [10, 20, 30, 255]);
  put(pixels, 32, 1, 0, [30, 48, 70, 255]);
  put(pixels, 32, 0, 1, [20, 40, 60, 255]);
  put(pixels, 32, 1, 1, [40, 80, 100, 255]);
  // Output (31,0): upper near [12,23,35] with lower far [32,65,85].
  // floor((...) / 2) gives [22,44,60]; at (32,0), upper far [22,37,55]
  // combines with the next lower primary [30,48,70], giving [26,42,62].
  const reopened = openPixels(convertTilesetArtToIso(snapshot(pixels)));
  deepEqual([...reopened.slice((31 * 32) * 4, (31 * 32) * 4 + 4)], [22, 44, 60, 255]);
  deepEqual([...reopened.slice((32 * 32) * 4, (32 * 32) * 4 + 4)], [26, 42, 62, 255]);
  // The .iso format discards the four corners; they reopen as transparent.
  deepEqual([...reopened.slice(0, 4)], [0, 0, 0, 0]);
});

test("permanent conversion treats the x=32 backing sample as transparent and preserves the primary", () => {
  const pixels = blank(32);
  put(pixels, 32, 30, 0, [50, 50, 50, 255]);
  put(pixels, 32, 31, 0, [90, 90, 90, 255]);
  // Lower diagonal's final primary contributes [90,90,90] at (62,15);
  // its companion at backing x=32 is transparent, then the upper far value
  // [75,75,75] combines with it using integer floor averaging.
  const reopened = openPixels(convertTilesetArtToIso(snapshot(pixels)));
  deepEqual([...reopened.slice((62 * 32 + 15) * 4, (62 * 32 + 15) * 4 + 4)], [82, 82, 82, 255]);
});

test("16-pixel TST artwork is doubled before applying the 32-pixel conversion", () => {
  const pixels = blank(16);
  put(pixels, 16, 0, 0, [77, 88, 99, 255]);
  const reopened = openPixels(convertTilesetArtToIso(snapshot(pixels, 16)));
  // The doubled source contributes the same primary and companion values at (31,0).
  deepEqual([...reopened.slice((31 * 32) * 4, (31 * 32) * 4 + 4)], [77, 88, 99, 255]);
});
test("permanent conversion rejects an opaque pixel that collides with the ISO transparency key", () => {
  const pixels = blank(32);
  put(pixels, 32, 0, 0, [0, 0, 1, 255]);
  put(pixels, 32, 1, 0, [0, 8, 9, 255]);
  throws(
    () => convertTilesetArtToIso(snapshot(pixels)),
    /Tile 1 has an opaque ISO pixel matching the \(0,1,2\) transparency key/,
  );
});
test("negative channel deltas truncate toward zero before half-down interpolation", () => {
  const pixels = blank(32);
  put(pixels, 32, 0, 0, [10, 10, 10, 255]);
  put(pixels, 32, 1, 0, [3, 3, 3, 255]);
  const reopened = openPixels(convertTilesetArtToIso(snapshot(pixels)));
  // d=trunc((3-10)/4)=-1; floor(d/2)=-1, so the near value is 9.
  deepEqual([...reopened.slice((31 * 32) * 4, (31 * 32) * 4 + 4)], [9, 9, 9, 255]);
});

test("an opaque lower-only diagonal remains transparent after group combination", () => {
  const pixels = blank(32);
  put(pixels, 32, 0, 1, [40, 50, 60, 255]);
  const reopened = openPixels(convertTilesetArtToIso(snapshot(pixels)));
  deepEqual([...reopened.slice((31 * 32) * 4, (31 * 32) * 4 + 4)], [0, 1, 2, 0]);
});

test("the last primary supplies the row-16 endpoint", () => {
  const pixels = blank(32);
  put(pixels, 32, 31, 1, [10, 10, 10, 255]);
  put(pixels, 32, 31, 2, [90, 90, 90, 255]);
  const reopened = openPixels(convertTilesetArtToIso(snapshot(pixels)));
  // Row 16 combines the upper diagonal's far value with the lower diagonal's endpoint.
  deepEqual([...reopened.slice((62 * 32 + 16) * 4, (62 * 32 + 16) * 4 + 4)], [50, 50, 50, 255]);
});
