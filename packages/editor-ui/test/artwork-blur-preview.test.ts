import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { applyArtworkEffect } from "@tk-reawakened/editor-model";
import { blurArtworkPreview, motionBlurArtworkPreview } from "../src/artwork-blur-preview.ts";

test("native blur matches the shared alpha-weighted effect on asymmetric images and boundaries", async () => {
  const width = 7, height = 5;
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    pixels.set([(i * 37) % 256, (i * 79) % 256, (i * 19) % 256, i % 4 === 0 ? 0 : (i * 53) % 256], i * 4);
  }
  const raster = { width, height, pixels };
  for (const radius of [1, 3, 8]) {
    deepEqual(await blurArtworkPreview(raster, radius, () => false), applyArtworkEffect(raster, { kind: "blur", radius }));
  }
});


test("native motion blur matches the shared directional and alpha rules", async () => {
  const width = 5, height = 4;
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) pixels.set([i * 9, i * 7, i * 3, i % 3 === 0 ? 0 : 255], i * 4);
  const raster = { width, height, pixels };
  for (const angle of [0, 30, 120, 270]) {
    deepEqual(await motionBlurArtworkPreview(raster, angle, 3, () => false), applyArtworkEffect(raster, { kind: "motion-blur", angle, length: 3 }));
  }
});
test("cancelling a scheduled native blur does not return a partial image", async () => {
  let probes = 0;
  const raster = { width: 3, height: 4, pixels: new Uint8Array(3 * 4 * 4).fill(255) };
  equal(await blurArtworkPreview(raster, 2, () => ++probes > 2), null);
});
