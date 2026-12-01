import { linePixels } from "@tk-reawakened/core";
import { artworkEffectDirection, type ArtworkEffectRaster } from "@tk-reawakened/editor-model";

/** Identical alpha-weighted square blur, scheduled in small row slices so the editor remains usable. */
export async function blurArtworkPreview(source: ArtworkEffectRaster, radius: number, cancelled: () => boolean): Promise<Uint8Array | null> {
  const { width, height, pixels } = source;
  const result = Uint8Array.from(pixels);
  const reach = Math.max(1, Math.min(8, Math.round(radius)));
  for (let y = 0; y < height; y += 1) {
    if (cancelled()) return null;
    let alpha = 0, red = 0, green = 0, blue = 0;
    const top = Math.max(0, y - reach), bottom = Math.min(height - 1, y + reach);
    const column = (x: number, sign: number): void => {
      for (let sy = top; sy <= bottom; sy += 1) {
        const at = (sy * width + x) * 4;
        const weight = (pixels[at + 3] ?? 0) * sign;
        alpha += weight;
        red += (pixels[at] ?? 0) * weight;
        green += (pixels[at + 1] ?? 0) * weight;
        blue += (pixels[at + 2] ?? 0) * weight;
      }
    };
    for (let x = 0; x <= Math.min(width - 1, reach); x += 1) column(x, 1);
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if ((pixels[at + 3] ?? 0) !== 0) {
        result[at] = Math.floor(red / alpha + 0.5);
        result[at + 1] = Math.floor(green / alpha + 0.5);
        result[at + 2] = Math.floor(blue / alpha + 0.5);
      }
      const remove = x - reach, add = x + reach + 1;
      if (remove >= 0) column(remove, -1);
      if (add < width) column(add, 1);
    }
    // A wide row is itself bounded by the 8,192-pixel contract. Yield more often on wide images.
    const rowsPerSlice = Math.max(1, Math.floor(32_768 / width));
    if ((y + 1) % rowsPerSlice === 0 && y + 1 < height) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return cancelled() ? null : result;
}

/** The shared motion-blur sampling rule, yielding between bounded rows and honouring cancellation. */
export async function motionBlurArtworkPreview(source: ArtworkEffectRaster, angle: number, length: number, cancelled: () => boolean): Promise<Uint8Array | null> {
  const { width, height, pixels } = source;
  const result = Uint8Array.from(pixels);
  const [dx, dy] = artworkEffectDirection(angle, Math.max(1, Math.min(32, Math.round(length))));
  const offsets = linePixels(0, 0, dx, dy);
  for (let y = 0; y < height; y += 1) {
    if (cancelled()) return null;
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if ((pixels[at + 3] ?? 0) === 0) continue;
      let count = 0, red = 0, green = 0, blue = 0;
      for (const [ox, oy] of offsets) {
        const sx = x + ox, sy = y + oy;
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        const sample = (sy * width + sx) * 4;
        if ((pixels[sample + 3] ?? 0) === 0) continue;
        count += 1;
        red += pixels[sample] ?? 0;
        green += pixels[sample + 1] ?? 0;
        blue += pixels[sample + 2] ?? 0;
      }
      result[at] = Math.floor(red / count + 0.5);
      result[at + 1] = Math.floor(green / count + 0.5);
      result[at + 2] = Math.floor(blue / count + 0.5);
    }
    const rowsPerSlice = Math.max(1, Math.floor(32_768 / width));
    if ((y + 1) % rowsPerSlice === 0 && y + 1 < height) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return cancelled() ? null : result;
}
