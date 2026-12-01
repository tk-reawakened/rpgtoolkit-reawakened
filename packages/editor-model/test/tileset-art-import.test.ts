import { deepEqual, match } from "node:assert/strict";
import { test } from "node:test";
import { cropTilesetImport, decodeTilesetImport } from "../src/tileset-art-import.ts";
import type { DecodedTexture } from "@tk-reawakened/core";

function bmp2x2(): Uint8Array {
  // Authored 24-bit Windows bitmap: bottom-up BGR rows with four-byte row alignment.
  return new Uint8Array([
    0x42, 0x4d, 70, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0,
    40, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1, 0, 24, 0,
    0, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    255, 0, 0, 255, 255, 255, 0, 0,
    0, 0, 255, 0, 255, 0, 0, 0,
  ]);
}

test("tileset import decodes supported bytes by signature and retains decoded RGBA", () => {
  const decoded = decodeTilesetImport({ name: "not-an-image.extension", bytes: bmp2x2() });
  if (!decoded.ok) throw new Error(decoded.error.message);
  deepEqual({ width: decoded.value.w, height: decoded.value.h }, { width: 2, height: 2 });
  deepEqual(decoded.value.rgba, new Uint8Array([
    255, 0, 0, 255, 0, 255, 0, 255,
    0, 0, 255, 255, 255, 255, 255, 255,
  ]));
});

test("tileset import reports unsupported signatures and corrupt image details with the supplied filename", () => {
  const ico = decodeTilesetImport({ name: "bitmap.dat", bytes: new Uint8Array([0, 0, 1, 0, 0, 0, 0, 0]) });
  if (ico.ok) throw new Error("expected ICO refusal");
  match(ico.error.message, /bitmap\.dat.*ICO/i);

  const wmf = decodeTilesetImport({ name: "picture.png", bytes: new Uint8Array([0xd7, 0xcd, 0xc6, 0x9a, 0, 0, 0, 0]) });
  if (wmf.ok) throw new Error("expected WMF refusal");
  match(wmf.error.message, /picture\.png.*WMF/i);

  const unsupported = decodeTilesetImport({ name: "image.png", bytes: new Uint8Array([1, 2, 3, 4]) });
  if (unsupported.ok) throw new Error("expected unsupported image refusal");
  match(unsupported.error.message, /image\.png.*unrecognised image signature/i);

  const corrupt = decodeTilesetImport({ name: "broken.bin", bytes: new Uint8Array([0x42, 0x4d]) });
  if (corrupt.ok) throw new Error("expected corrupt image refusal");
  match(corrupt.error.message, /broken\.bin.*(incomplete|offset|truncat)/i);
});

test("tileset crop copies a nonzero-origin square exactly, in row-major RGBA order", () => {
  const image: DecodedTexture = {
    w: 3,
    h: 2,
    rgba: new Uint8Array([
      10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33,
      40, 41, 42, 43, 50, 51, 52, 53, 60, 61, 62, 63,
    ]),
  };
  const crop = cropTilesetImport(image, 2, 1, 0);
  if (!crop.ok) throw new Error(crop.error.message);
  deepEqual(crop.value, new Uint8Array([
    20, 21, 22, 23, 30, 31, 32, 33,
    50, 51, 52, 53, 60, 61, 62, 63,
  ]));
});

test("tileset crop rejects invalid size, origin, bounds, and incomplete raster data", () => {
  const image: DecodedTexture = { w: 3, h: 2, rgba: new Uint8Array(24) };
  for (const [size, x, y] of [[0, 0, 0], [-1, 0, 0], [1.5, 0, 0], [1, -1, 0], [1, 0, -1], [2, 2, 0], [2, 0, 1]]) {
    const result = cropTilesetImport(image, size!, x!, y!);
    if (result.ok) throw new Error(`expected crop rejection for ${size}, ${x}, ${y}`);
  }
  const incomplete = cropTilesetImport({ w: 2, h: 2, rgba: new Uint8Array(15) }, 1, 0, 0);
  if (incomplete.ok) throw new Error("expected incomplete raster rejection");
});
