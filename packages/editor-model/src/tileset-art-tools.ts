import { ellipsePixels, linePixels, rectOutlinePixels, type PixelPoint, type Rect } from "@tk-reawakened/core";
import type { TilesetArtTile, TilesetPixelChange } from "./tileset-art-document.ts";

export type TilesetArtTool = "pencil" | "eraser" | "dropper" | "fill" | "replace" | "line" | "rectangle" | "rectangle-filled" | "ellipse" | "ellipse-filled";
export type PixelRgba = readonly [number, number, number, number];

function box(start: PixelPoint, end: PixelPoint): Rect {
  const x = Math.min(start[0], end[0]);
  const y = Math.min(start[1], end[1]);
  return { x, y, w: Math.abs(start[0] - end[0]) + 1, h: Math.abs(start[1] - end[1]) + 1 };
}

function filledRectangle(rect: Rect): PixelPoint[] {
  const points: PixelPoint[] = [];
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) points.push([x, y]);
  }
  return points;
}


/** Returns the inclusive, clipped pixels for a drawing preview or accepted gesture. */
export function tilesetArtGesturePixels(tool: TilesetArtTool, start: PixelPoint, end: PixelPoint, width: number, height: number): PixelPoint[] {
  if (![start[0], start[1], end[0], end[1], width, height].every(Number.isInteger) || width <= 0 || height <= 0) return [];
  let points: readonly PixelPoint[];
  if (tool === "line") points = linePixels(start[0], start[1], end[0], end[1]);
  else if (tool === "rectangle") points = rectOutlinePixels(box(start, end));
  else if (tool === "rectangle-filled") points = filledRectangle(box(start, end));
  else if (tool === "ellipse") points = ellipsePixels(box(start, end), false);
  else if (tool === "ellipse-filled") points = ellipsePixels(box(start, end), true);
  else points = [[end[0], end[1]]];
  const pixels: PixelPoint[] = [];
  const seen = new Set<number>();
  for (const point of points) {
    const [x, y] = point;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const key = y * width + x;
    if (seen.has(key)) continue;
    seen.add(key);
    pixels.push(point);
  }
  return pixels;
}

function colorAt(tile: TilesetArtTile, x: number, y: number): PixelRgba {
  const at = (y * tile.width + x) * 4;
  return [tile.pixels[at] ?? 0, tile.pixels[at + 1] ?? 0, tile.pixels[at + 2] ?? 0, tile.pixels[at + 3] ?? 0];
}

function sameColor(left: PixelRgba, right: PixelRgba): boolean {
  return left[3] === right[3] && (left[3] === 0 || (left[0] === right[0] && left[1] === right[1] && left[2] === right[2]));
}

/** Replace one connected transparent-or-opaque region, using four-way pixel adjacency. */
export function tilesetArtFill(tile: TilesetArtTile, startX: number, startY: number, rgba: PixelRgba): TilesetPixelChange[] {
  if (!Number.isInteger(startX) || !Number.isInteger(startY) || startX < 0 || startY < 0 || startX >= tile.width || startY >= tile.height) return [];
  const target = colorAt(tile, startX, startY);
  if (sameColor(target, rgba)) return [];
  const pending = [startY * tile.width + startX];
  const seen = new Set<number>();
  const changes: TilesetPixelChange[] = [];
  for (let index = 0; index < pending.length; index += 1) {
    const key = pending[index]!;
    if (seen.has(key)) continue;
    seen.add(key);
    const x = key % tile.width;
    const y = Math.floor(key / tile.width);
    if (!sameColor(colorAt(tile, x, y), target)) continue;
    changes.push({ x, y, rgba });
    if (x > 0) pending.push(key - 1);
    if (x + 1 < tile.width) pending.push(key + 1);
    if (y > 0) pending.push(key - tile.width);
    if (y + 1 < tile.height) pending.push(key + tile.width);
  }
  return changes;
}

/** Replace every pixel matching the sampled opaque RGB or transparency in this tile. */
export function tilesetArtReplace(tile: TilesetArtTile, startX: number, startY: number, rgba: PixelRgba, sampled?: PixelRgba): TilesetPixelChange[] {
  if (sampled === undefined && (!Number.isInteger(startX) || !Number.isInteger(startY) || startX < 0 || startY < 0 || startX >= tile.width || startY >= tile.height)) return [];
  const target = sampled ?? colorAt(tile, startX, startY);
  if (sameColor(target, rgba)) return [];
  const changes: TilesetPixelChange[] = [];
  for (let y = 0; y < tile.height; y += 1) {
    for (let x = 0; x < tile.width; x += 1) {
      if (sameColor(colorAt(tile, x, y), target)) changes.push({ x, y, rgba });
    }
  }
  return changes;
}

/** Read one stored display pixel without turning transparent RGB residue into visible color. */
export function tilesetArtSample(tile: TilesetArtTile, x: number, y: number): PixelRgba | null {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= tile.width || y >= tile.height) return null;
  const rgba = colorAt(tile, x, y);
  return rgba[3] === 0 ? [0, 0, 0, 0] : rgba;

}
export type TilesetArtTransform =
  | "rotate-90-clockwise" | "rotate-180" | "rotate-90-counterclockwise"
  | "mirror-horizontal" | "flip-vertical"
  | "cut-upper-left" | "cut-upper-right" | "cut-lower-left" | "cut-lower-right"
  | "skew-right-wrap" | "skew-left-wrap" | "skew-right-broken" | "skew-left-broken";
export type TilesetArtScrollDirection = "north" | "south" | "east" | "west";

export type TilesetArtTransformOperation =
  | { readonly type: "transform"; readonly transform: TilesetArtTransform }
  | { readonly type: "scroll"; readonly direction: TilesetArtScrollDirection; readonly amount: number };
type SourcePixel = (x: number, y: number) => number | null;

/** Return the source pixel's row-major index, or null when this operation clears the destination. */
export function tilesetArtSourcePixelIndex(size: number, x: number, y: number, operation: TilesetArtTransformOperation): number | null {
  if (!Number.isInteger(size) || size <= 0 || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= size || y >= size) return null;
  if (operation.type === "transform") {
    switch (operation.transform) {
      case "rotate-90-clockwise": return (size - 1 - x) * size + y;
      case "rotate-180": return (size - 1 - y) * size + size - 1 - x;
      case "rotate-90-counterclockwise": return x * size + size - 1 - y;
      case "mirror-horizontal": return y * size + size - 1 - x;
      case "flip-vertical": return (size - 1 - y) * size + x;
      case "cut-upper-left": return x + y < size - 1 ? null : y * size + x;
      case "cut-upper-right": return x > y ? null : y * size + x;
      case "cut-lower-left": return x < y ? null : y * size + x;
      case "cut-lower-right": return x + y > size - 1 ? null : y * size + x;
      case "skew-right-wrap": return y * size + ((x - y) % size + size) % size;
      case "skew-left-wrap": return y * size + ((x + y) % size + size) % size;
      case "skew-right-broken": return x - y < 0 ? null : y * size + x - y;
      case "skew-left-broken": return x + y >= size ? null : y * size + x + y;
      default: return null;
    }
  }
  if (!Number.isInteger(operation.amount) || operation.amount <= 0) return null;
  const offset = operation.amount % size;
  switch (operation.direction) {
    case "north": return ((y + offset) % size) * size + x;
    case "south": return ((y - offset + size) % size) * size + x;
    case "east": return y * size + (x - offset + size) % size;
    case "west": return y * size + (x + offset) % size;
    default: return null;
  }
}

function remapTile(tile: TilesetArtTile, sourceAt: SourcePixel): TilesetPixelChange[] {
  const { width, height } = tile;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || width !== height || tile.pixels.length !== width * height * 4) return [];
  const changes: TilesetPixelChange[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = sourceAt(x, y);
      const sourceOffset = source === null ? -1 : source * 4;
      const red = sourceOffset < 0 ? 0 : tile.pixels[sourceOffset] ?? 0;
      const green = sourceOffset < 0 ? 0 : tile.pixels[sourceOffset + 1] ?? 0;
      const blue = sourceOffset < 0 ? 0 : tile.pixels[sourceOffset + 2] ?? 0;
      const alpha = sourceOffset < 0 ? 0 : tile.pixels[sourceOffset + 3] ?? 0;
      const targetOffset = (y * width + x) * 4;
      if (tile.pixels[targetOffset + 3] !== alpha
        || (alpha !== 0 && (tile.pixels[targetOffset] !== red || tile.pixels[targetOffset + 1] !== green || tile.pixels[targetOffset + 2] !== blue))) {
        changes.push({ x, y, rgba: [red, green, blue, alpha] });
      }
    }
  }
  return changes;
}

/** Transform one square TST tile into pixel changes for previews and expected-result checks. */
export function tilesetArtTransform(tile: TilesetArtTile, transform: TilesetArtTransform): TilesetPixelChange[] {
  const { width } = tile;
  if (!Number.isInteger(width) || width <= 0 || width !== tile.height || tile.pixels.length !== width * width * 4) return [];
  return remapTile(tile, (x, y) => tilesetArtSourcePixelIndex(width, x, y, { type: "transform", transform }));
}

/** Wrap-scroll a square TST tile by a positive number of pixels. */
export function tilesetArtScroll(tile: TilesetArtTile, direction: TilesetArtScrollDirection, amount: number): TilesetPixelChange[] {
  if (!Number.isInteger(amount) || amount <= 0 || tile.width !== tile.height || tile.width <= 0) return [];
  return remapTile(tile, (x, y) => tilesetArtSourcePixelIndex(tile.width, x, y, { type: "scroll", direction, amount }));
}
