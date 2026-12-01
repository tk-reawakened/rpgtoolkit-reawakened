import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { applyArtworkEffect, artworkEffectChanges, type ArtworkEffectRaster } from "../src/artwork-effects.ts";

function raster(width: number, height: number, pixels: readonly number[]): ArtworkEffectRaster {
  return { width, height, pixels };
}

test("overlay uses percentage opacity, source alpha, and straight-alpha source-over", () => {
  const source = raster(2, 1, [20, 40, 60, 255, 100, 50, 0, 128]);
  const overlay = raster(2, 1, [220, 120, 20, 255, 0, 200, 100, 0]);
  deepEqual([...applyArtworkEffect(source, { kind: "overlay", source: overlay, opacity: 50 })], [120, 80, 40, 255, 100, 50, 0, 128]);

  const halfAlpha = raster(1, 1, [20, 40, 60, 128]);
  const halfOverlay = raster(1, 1, [200, 100, 0, 128]);
  deepEqual([...applyArtworkEffect(halfAlpha, { kind: "overlay", source: halfOverlay, opacity: 100 })], [140, 80, 20, 192]);
  deepEqual([...applyArtworkEffect(source, { kind: "overlay", source: overlay, opacity: 0 })], Array.from(source.pixels));
  const transparent = raster(1, 1, [0, 1, 2, 0]);
  deepEqual([...applyArtworkEffect(transparent, { kind: "overlay", source: transparent, opacity: 50 })], [0, 0, 0, 0]);
});

test("shade clamps each RGB channel and preserves alpha", () => {
  deepEqual([...applyArtworkEffect(raster(2, 1, [250, 4, 90, 128, 5, 240, 0, 0]), { kind: "shade", red: 20, green: -10, blue: 165 })], [255, 0, 255, 128, 5, 240, 0, 0]);
});

test("grayscale uses weighted rounded channels and preserves coverage", () => {
  deepEqual([...applyArtworkEffect(raster(2, 1, [255, 0, 0, 128, 1, 1, 1, 0]), { kind: "grayscale" })], [76, 76, 76, 128, 1, 1, 1, 0]);
});

test("square blur clips at raster edges, weights by alpha, and keeps center alpha", () => {
  const source = raster(3, 1, [255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 128]);
  deepEqual([...applyArtworkEffect(source, { kind: "blur", radius: 1 })], [255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 128]);
  const weighted = raster(2, 1, [255, 0, 0, 255, 0, 255, 0, 128]);
  deepEqual([...applyArtworkEffect(weighted, { kind: "blur", radius: 1 })], [170, 85, 0, 255, 170, 85, 0, 128]);
});

test("motion blur follows the downward line direction, clips, and preserves alpha", () => {
  const source = raster(2, 2, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 128, 255, 255, 255, 255]);
  deepEqual([...applyArtworkEffect(source, { kind: "motion-blur", angle: 90, length: 1 })], [128, 0, 128, 255, 128, 255, 128, 255, 0, 0, 255, 128, 255, 255, 255, 255]);
});

test("an exact half-pixel on a 30-degree effect line rounds down-right", () => {
  const source = raster(2, 2, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 240, 120, 40, 255]);
  const motion = applyArtworkEffect(source, { kind: "motion-blur", angle: 30, length: 1 });
  deepEqual([...motion.subarray(0, 4)], [248, 60, 20, 255]);
  const shadow = applyArtworkEffect(source, { kind: "shadow", angle: 30, length: 1, strength: 50, blockers: [[0, 0]] });
  deepEqual([...shadow], [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 120, 60, 20, 255]);
});

test("shadow clips, excludes all blockers, skips holes, and darkens overlapping lines once", () => {
  const source = raster(5, 1, [100, 80, 60, 255, 200, 160, 120, 255, 100, 80, 60, 255, 30, 20, 10, 0, 40, 30, 20, 255]);
  deepEqual([...applyArtworkEffect(source, { kind: "shadow", angle: 0, length: 3, strength: 50, blockers: [[0, 0], [1, 0], [2, 0]] })], [100, 80, 60, 255, 200, 160, 120, 255, 100, 80, 60, 255, 30, 20, 10, 0, 20, 15, 10, 255]);
  deepEqual([...applyArtworkEffect(source, { kind: "shadow", angle: 0, length: 3, strength: 0, blockers: [[0, 0]] })], Array.from(source.pixels));
});

test("texture uses a stable unsigned LCG sequence, including transparent pixel steps", () => {
  const source = raster(3, 1, [10, 20, 30, 255, 9, 8, 7, 0, 254, 0, 1, 255]);
  const effect = { kind: "texture", seed: 1, amount: 2 } as const;
  const expected = [11, 21, 31, 255, 9, 8, 7, 0, 255, 1, 2, 255];
  deepEqual([...applyArtworkEffect(source, effect)], expected);
  deepEqual([...applyArtworkEffect(source, effect)], expected);
});

test("pattern applies the repeated Bayer threshold with strict coverage comparison", () => {
  const sourcePixels: number[] = [];
  for (let pixel = 0; pixel < 16; pixel += 1) sourcePixels.push(pixel + 1, pixel + 1, pixel + 1, 255);
  const expected: number[] = [];
  const retained = new Set([0, 2, 5, 7, 8, 10, 13, 15]);
  for (let pixel = 0; pixel < 16; pixel += 1) expected.push(...(retained.has(pixel) ? [pixel + 1, pixel + 1, pixel + 1, 255] : [0, 0, 0, 0]));
  deepEqual([...applyArtworkEffect(raster(4, 4, sourcePixels), { kind: "pattern", coverage: 50 })], expected);
  deepEqual([...applyArtworkEffect(raster(4, 4, sourcePixels), { kind: "pattern", coverage: 100 })], sourcePixels);
  const repeated = applyArtworkEffect(raster(5, 5, Array.from({ length: 100 }, () => 255)), { kind: "pattern", coverage: 50 });
  deepEqual([...repeated.filter((_, index) => index % 4 === 3)], [
    255, 0, 255, 0, 255,
    0, 255, 0, 255, 0,
    255, 0, 255, 0, 255,
    0, 255, 0, 255, 0,
    255, 0, 255, 0, 255,
  ]);
});

test("effect changes omit no-ops, normalize transparent RGB, and stay row-major", () => {
  const source = raster(3, 1, [9, 8, 7, 0, 10, 20, 30, 255, 40, 50, 60, 255]);
  deepEqual(artworkEffectChanges(source, new Uint8Array([0, 0, 0, 0, 10, 20, 30, 255, 41, 50, 60, 255])), [
    { x: 2, y: 0, rgba: [41, 50, 60, 255] },
  ]);
  deepEqual(artworkEffectChanges(source, new Uint8Array(source.pixels)), []);
  equal([...applyArtworkEffect(source, { kind: "shade", red: 1, green: 0, blue: 0 })][3], 0);
});
