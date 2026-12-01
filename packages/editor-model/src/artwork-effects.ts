/** Tile effect arithmetic from docs/editor-features.md#preview-tile-effects-before-applying. */
import { cos, linePixels, sin, toRadians } from "@tk-reawakened/core";
import type { TilesetPixelChange } from "./tileset-art-document.ts";

/** A DOM-free row-major RGBA raster. */
export interface ArtworkEffectRaster {
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayLike<number>;
}

export type ArtworkEffect =
  | { readonly kind: "overlay"; readonly source: ArtworkEffectRaster; readonly opacity: number }
  | { readonly kind: "shade"; readonly red: number; readonly green: number; readonly blue: number }
  | { readonly kind: "grayscale" }
  | { readonly kind: "blur"; readonly radius: number }
  | { readonly kind: "motion-blur"; readonly angle: number; readonly length: number }
  | { readonly kind: "shadow"; readonly angle: number; readonly length: number; readonly strength: number; readonly blockers: readonly (readonly [number, number])[] }
  | { readonly kind: "texture"; readonly seed: number; readonly amount: number }
  | { readonly kind: "pattern"; readonly coverage: number };

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const roundHalfUp = (value: number): number => Math.floor(value + 0.5);
const PATTERN_THRESHOLDS = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

function copyRaster(raster: ArtworkEffectRaster): Uint8Array {
  const result = new Uint8Array(raster.width * raster.height * 4);
  for (let i = 0; i < result.length; i += 1) result[i] = raster.pixels[i] ?? 0;
  return result;
}

export function artworkEffectDirection(angle: number, length: number): readonly [number, number] {
  const degrees = ((angle % 360) + 360) % 360;
  const radians = toRadians(degrees);
  // At whole-degree angles these are the only exact half components. Keep
  // polynomial approximation error from shifting either side of a pixel tie.
  const x = degrees === 60 || degrees === 300 ? 0.5 : degrees === 120 || degrees === 240 ? -0.5 : cos(radians);
  const y = degrees === 30 || degrees === 150 ? 0.5 : degrees === 210 || degrees === 330 ? -0.5 : sin(radians);
  return [Math.round(x * length), Math.round(y * length)];
}

/** Apply one preview effect to the original raster, returning new row-major bytes. */
export function applyArtworkEffect(raster: ArtworkEffectRaster, effect: ArtworkEffect): Uint8Array {
  const { width, height } = raster;
  const pixels = raster.pixels;
  const result = copyRaster(raster);
  const pixelCount = width * height;

  switch (effect.kind) {
    case "overlay": {
      if (effect.source.width !== width || effect.source.height !== height) return result;
      const opacity = roundHalfUp(clamp(effect.opacity, 0, 100) * 255 / 100);
      if (opacity === 0) return result;
      const overlay = effect.source.pixels;
      for (let pixel = 0, at = 0; pixel < pixelCount; pixel += 1, at += 4) {
        const sourceAlpha = roundHalfUp((overlay[at + 3] ?? 0) * opacity / 255);
        if (sourceAlpha === 0) {
          if ((pixels[at + 3] ?? 0) === 0) result.fill(0, at, at + 4);
          continue;
        }
        const destinationAlpha = pixels[at + 3] ?? 0;
        const numerator = sourceAlpha * 255 + destinationAlpha * (255 - sourceAlpha);
        result[at] = roundHalfUp(((overlay[at] ?? 0) * sourceAlpha * 255 + (pixels[at] ?? 0) * destinationAlpha * (255 - sourceAlpha)) / numerator);
        result[at + 1] = roundHalfUp(((overlay[at + 1] ?? 0) * sourceAlpha * 255 + (pixels[at + 1] ?? 0) * destinationAlpha * (255 - sourceAlpha)) / numerator);
        result[at + 2] = roundHalfUp(((overlay[at + 2] ?? 0) * sourceAlpha * 255 + (pixels[at + 2] ?? 0) * destinationAlpha * (255 - sourceAlpha)) / numerator);
        result[at + 3] = roundHalfUp(numerator / 255);
      }
      return result;
    }
    case "shade": {
      for (let at = 0; at < result.length; at += 4) {
        if (pixels[at + 3] === 0) continue;
        result[at] = clamp((pixels[at] ?? 0) + effect.red, 0, 255);
        result[at + 1] = clamp((pixels[at + 1] ?? 0) + effect.green, 0, 255);
        result[at + 2] = clamp((pixels[at + 2] ?? 0) + effect.blue, 0, 255);
      }
      return result;
    }
    case "grayscale": {
      for (let at = 0; at < result.length; at += 4) {
        if (pixels[at + 3] === 0) continue;
        const grey = roundHalfUp(((pixels[at] ?? 0) * 299 + (pixels[at + 1] ?? 0) * 587 + (pixels[at + 2] ?? 0) * 114) / 1000);
        result[at] = grey;
        result[at + 1] = grey;
        result[at + 2] = grey;
      }
      return result;
    }
    case "blur": {
      const radius = clamp(Math.round(effect.radius), 1, 8);
      for (let y = 0; y < height; y += 1) {
        const top = Math.max(0, y - radius);
        const bottom = Math.min(height - 1, y + radius);
        for (let x = 0; x < width; x += 1) {
          const at = (y * width + x) * 4;
          if ((pixels[at + 3] ?? 0) === 0) continue;
          const left = Math.max(0, x - radius);
          const right = Math.min(width - 1, x + radius);
          let alphaWeight = 0;
          let red = 0;
          let green = 0;
          let blue = 0;
          for (let sampleY = top; sampleY <= bottom; sampleY += 1) {
            for (let sampleX = left; sampleX <= right; sampleX += 1) {
              const sampleAt = (sampleY * width + sampleX) * 4;
              const alpha = pixels[sampleAt + 3] ?? 0;
              alphaWeight += alpha;
              red += (pixels[sampleAt] ?? 0) * alpha;
              green += (pixels[sampleAt + 1] ?? 0) * alpha;
              blue += (pixels[sampleAt + 2] ?? 0) * alpha;
            }
          }
          result[at] = roundHalfUp(red / alphaWeight);
          result[at + 1] = roundHalfUp(green / alphaWeight);
          result[at + 2] = roundHalfUp(blue / alphaWeight);
        }
      }
      return result;
    }
    case "motion-blur": {
      const length = clamp(Math.round(effect.length), 1, 32);
      const [dx, dy] = artworkEffectDirection(effect.angle, length);
      const offsets = linePixels(0, 0, dx, dy);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const at = (y * width + x) * 4;
          if ((pixels[at + 3] ?? 0) === 0) continue;
          let samples = 0;
          let red = 0;
          let green = 0;
          let blue = 0;
          for (const [offsetX, offsetY] of offsets) {
            const sampleX = x + offsetX;
            const sampleY = y + offsetY;
            if (sampleX < 0 || sampleY < 0 || sampleX >= width || sampleY >= height) continue;
            const sampleAt = (sampleY * width + sampleX) * 4;
            if ((pixels[sampleAt + 3] ?? 0) === 0) continue;
            samples += 1;
            red += pixels[sampleAt] ?? 0;
            green += pixels[sampleAt + 1] ?? 0;
            blue += pixels[sampleAt + 2] ?? 0;
          }
          result[at] = roundHalfUp(red / samples);
          result[at + 1] = roundHalfUp(green / samples);
          result[at + 2] = roundHalfUp(blue / samples);
        }
      }
      return result;
    }
    case "shadow": {
      const length = clamp(Math.round(effect.length), 1, 32);
      const strength = clamp(effect.strength, 0, 100);
      if (strength === 0 || effect.blockers.length === 0) return result;
      const [dx, dy] = artworkEffectDirection(effect.angle, length);
      const blockers = new Uint8Array(pixelCount);
      const affected = new Uint8Array(pixelCount);
      for (const [x, y] of effect.blockers) {
        if (Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height) blockers[y * width + x] = 1;
      }
      const offsets = linePixels(0, 0, dx, dy);
      for (const [x, y] of effect.blockers) {
        if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) continue;
        for (const [offsetX, offsetY] of offsets) {
          const sampleX = x + offsetX;
          const sampleY = y + offsetY;
          if (sampleX < 0 || sampleY < 0 || sampleX >= width || sampleY >= height) continue;
          const index = sampleY * width + sampleX;
          if (blockers[index] === 0 && (pixels[index * 4 + 3] ?? 0) > 0) affected[index] = 1;
        }
      }
      for (let pixel = 0; pixel < pixelCount; pixel += 1) {
        if (affected[pixel] === 0) continue;
        const at = pixel * 4;
        result[at] = roundHalfUp((pixels[at] ?? 0) * (100 - strength) / 100);
        result[at + 1] = roundHalfUp((pixels[at + 1] ?? 0) * (100 - strength) / 100);
        result[at + 2] = roundHalfUp((pixels[at + 2] ?? 0) * (100 - strength) / 100);
      }
      return result;
    }
    case "texture": {
      const amount = clamp(Math.round(effect.amount), 0, 255);
      if (amount === 0) return result;
      const range = amount * 2 + 1;
      let state = effect.seed >>> 0;
      for (let pixel = 0, at = 0; pixel < pixelCount; pixel += 1, at += 4) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        if ((pixels[at + 3] ?? 0) === 0) continue;
        const delta = (state % range) - amount;
        result[at] = clamp((pixels[at] ?? 0) + delta, 0, 255);
        result[at + 1] = clamp((pixels[at + 1] ?? 0) + delta, 0, 255);
        result[at + 2] = clamp((pixels[at + 2] ?? 0) + delta, 0, 255);
      }
      return result;
    }
    case "pattern": {
      const coverage = clamp(effect.coverage, 0, 100);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (PATTERN_THRESHOLDS[(y % 4) * 4 + (x % 4)]! * 100 < coverage * 16) continue;
          const at = (y * width + x) * 4;
          result[at] = 0;
          result[at + 1] = 0;
          result[at + 2] = 0;
          result[at + 3] = 0;
        }
      }
      return result;
    }
  }
}

/** Return normalized changed pixels in row-major order; transparent RGB residue is not observable. */
export function artworkEffectChanges(raster: ArtworkEffectRaster, result: Uint8Array): TilesetPixelChange[] {
  const changes: TilesetPixelChange[] = [];
  for (let y = 0; y < raster.height; y += 1) {
    for (let x = 0; x < raster.width; x += 1) {
      const at = (y * raster.width + x) * 4;
      const beforeAlpha = raster.pixels[at + 3] ?? 0;
      const afterAlpha = result[at + 3] ?? 0;
      const beforeRed = beforeAlpha === 0 ? 0 : raster.pixels[at] ?? 0;
      const beforeGreen = beforeAlpha === 0 ? 0 : raster.pixels[at + 1] ?? 0;
      const beforeBlue = beforeAlpha === 0 ? 0 : raster.pixels[at + 2] ?? 0;
      const afterRed = afterAlpha === 0 ? 0 : result[at] ?? 0;
      const afterGreen = afterAlpha === 0 ? 0 : result[at + 1] ?? 0;
      const afterBlue = afterAlpha === 0 ? 0 : result[at + 2] ?? 0;
      if (beforeAlpha === afterAlpha && beforeRed === afterRed && beforeGreen === afterGreen && beforeBlue === afterBlue) continue;
      changes.push({ x, y, rgba: [afterRed, afterGreen, afterBlue, afterAlpha] });
    }
  }
  return changes;
}
