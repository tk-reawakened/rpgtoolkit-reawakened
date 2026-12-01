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
export function tilesetArtReplace(tile: TilesetArtTile, startX: number, startY: number, rgba: PixelRgba): TilesetPixelChange[] {
  if (!Number.isInteger(startX) || !Number.isInteger(startY) || startX < 0 || startY < 0 || startX >= tile.width || startY >= tile.height) return [];
  const target = colorAt(tile, startX, startY);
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
