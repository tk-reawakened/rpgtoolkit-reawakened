import { ellipsePixels, linePixels, rectOutlinePixels, type DecodedTexture } from "@tk-reawakened/core";
import { applyArtworkEffect, type ArtworkEffectRaster } from "./artwork-effects.ts";
import { tilesetArtSourcePixelIndex, type PixelRgba, type TilesetArtTransformOperation } from "./tileset-art-tools.ts";
import type { ArtworkPixelEffect, ArtworkPixelOperation, ArtworkPixelRect, ArtworkPixelScope } from "./artwork-source-pixel-types.ts";

/** Each retained horizontal span is fixed-width, independent of cel stride. */
export const ARTWORK_PIXEL_SPAN_WIDTH = 256;
export const ARTWORK_PIXEL_SPAN_BYTES = ARTWORK_PIXEL_SPAN_WIDTH * 4;
export const ARTWORK_PIXEL_MAX_SPANS = 65_536;
export const ARTWORK_PIXEL_MAX_RGBA_BYTES = 64 * 1024 * 1024;
export type PixelSpanAllocationKind = "base" | "changed";
const spanAllocations = new WeakMap<ArrayBufferLike, PixelSpanAllocationKind>();
const capturedPixelSpanAllocations = new WeakSet<ArrayBufferLike>();
const capturedPixelRasters = new WeakSet<object>();
export function registerPixelSpanAllocation(span: Uint8Array, kind: PixelSpanAllocationKind): void {
  spanAllocations.set(span.buffer, kind);
  capturedPixelSpanAllocations.add(span.buffer);
}
export function isCapturedPixelSpan(span: Uint8Array): boolean { return capturedPixelSpanAllocations.has(span.buffer); }
export function registerCapturedPixelRaster<T extends PixelRaster>(raster: T): T { capturedPixelRasters.add(raster); return raster; }
export function isCapturedPixelRaster(value: unknown): value is PixelRaster {
  return typeof value === "object" && value !== null && capturedPixelRasters.has(value);
}
export function pixelSpanAllocation(span: Uint8Array): { readonly identity: object; readonly byteLength: number; readonly kind: PixelSpanAllocationKind } {
  return { identity: span.buffer, byteLength: span.buffer.byteLength, kind: spanAllocations.get(span.buffer) ?? "changed" };
}

interface SpanNode {
  readonly key: string;
  readonly value: Uint8Array;
  readonly left: SpanNode | null;
  readonly right: SpanNode | null;
  readonly height: number;
  readonly size: number;
}
const nodeHeight = (node: SpanNode | null): number => node?.height ?? 0;
const nodeSize = (node: SpanNode | null): number => node?.size ?? 0;
function makeSpanNode(key: string, value: Uint8Array, left: SpanNode | null, right: SpanNode | null): SpanNode {
  return { key, value, left, right, height: 1 + Math.max(nodeHeight(left), nodeHeight(right)), size: 1 + nodeSize(left) + nodeSize(right) };
}
function balanceSpanNode(node: SpanNode): SpanNode {
  const balance = nodeHeight(node.left) - nodeHeight(node.right);
  if (balance > 1) {
    const left = node.left!;
    if (nodeHeight(left.left) < nodeHeight(left.right)) {
      const pivot = left.right!;
      const rotated = makeSpanNode(pivot.key, pivot.value, makeSpanNode(left.key, left.value, left.left, pivot.left), pivot.right);
      return balanceSpanNode(makeSpanNode(node.key, node.value, rotated, node.right));
    }
    return makeSpanNode(left.key, left.value, left.left, makeSpanNode(node.key, node.value, left.right, node.right));
  }
  if (balance < -1) {
    const right = node.right!;
    if (nodeHeight(right.right) < nodeHeight(right.left)) {
      const pivot = right.left!;
      const rotated = makeSpanNode(pivot.key, pivot.value, pivot.left, makeSpanNode(right.key, right.value, pivot.right, right.right));
      return balanceSpanNode(makeSpanNode(node.key, node.value, node.left, rotated));
    }
    return makeSpanNode(right.key, right.value, makeSpanNode(node.key, node.value, node.left, right.left), right.right);
  }
  return node;
}
function setSpanNode(root: SpanNode | null, key: string, value: Uint8Array): SpanNode {
  if (root === null) return makeSpanNode(key, value, null, null);
  if (key === root.key) return makeSpanNode(key, value, root.left, root.right);
  return balanceSpanNode(key < root.key
    ? makeSpanNode(root.key, root.value, setSpanNode(root.left, key, value), root.right)
    : makeSpanNode(root.key, root.value, root.left, setSpanNode(root.right, key, value)));
}
class PersistentPixelSpanMap {
  readonly #root: SpanNode | null;
  private constructor(root: SpanNode | null) { this.#root = root; }
  static from(source: ReadonlyMap<string, Uint8Array>, updates?: ReadonlyMap<string, Uint8Array>): PersistentPixelSpanMap {
    let root: SpanNode | null = source instanceof PersistentPixelSpanMap ? source.#root : null;
    if (root === null || !(source instanceof PersistentPixelSpanMap)) {
      for (const [key, value] of source) root = setSpanNode(root, key, value);
    }
    for (const [key, value] of updates ?? []) root = setSpanNode(root, key, value);
    return new PersistentPixelSpanMap(root);
  }
  get size(): number { return nodeSize(this.#root); }
  get(key: string): Uint8Array | undefined {
    let node = this.#root;
    while (node !== null) { if (key === node.key) return node.value; node = key < node.key ? node.left : node.right; }
    return undefined;
  }
  has(key: string): boolean { return this.get(key) !== undefined; }
  *entries(): IterableIterator<[string, Uint8Array]> {
    const stack: SpanNode[] = [];
    let node = this.#root;
    while (node !== null || stack.length > 0) {
      while (node !== null) { stack.push(node); node = node.left; }
      node = stack.pop()!;
      yield [node.key, node.value];
      node = node.right;
    }
  }
  *keys(): IterableIterator<string> { for (const [key] of this.entries()) yield key; }
  *values(): IterableIterator<Uint8Array> { for (const [, value] of this.entries()) yield value; }
  [Symbol.iterator](): IterableIterator<[string, Uint8Array]> { return this.entries(); }
  forEach(callback: (value: Uint8Array, key: string, map: ReadonlyMap<string, Uint8Array>) => void, thisArg?: unknown): void {
    for (const [key, value] of this.entries()) callback.call(thisArg, value, key, this as unknown as ReadonlyMap<string, Uint8Array>);
  }
}
function persistentSpanUpdates(base: ReadonlyMap<string, Uint8Array>, updates: ReadonlyMap<string, Uint8Array>): ReadonlyMap<string, Uint8Array> {
  return PersistentPixelSpanMap.from(base, updates) as unknown as ReadonlyMap<string, Uint8Array>;
}
export function applyPixelSpanUpdates(base: ReadonlyMap<string, Uint8Array>, updates: Iterable<PixelSpan>): ReadonlyMap<string, Uint8Array> {
  const changed = new Map<string, Uint8Array>();
  for (const span of updates) changed.set(spanKey(span.y, span.chunkX), span.rgba);
  return persistentSpanUpdates(base, changed);
}
export const ARTWORK_PIXEL_MAX_EFFECT_PIXELS = ARTWORK_PIXEL_MAX_RGBA_BYTES / 32;

export interface PixelSpan {
  readonly y: number;
  readonly chunkX: number;
  readonly rgba: Uint8Array;
}
export interface CapturedPixelRect {
  readonly rect: ArtworkPixelRect;
  readonly spans: readonly PixelSpan[];
}
export interface PixelRaster {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly spans: ReadonlyMap<string, Uint8Array>;
  readonly changedKeys?: ReadonlySet<string>;
}
export type PixelRasterResult = { readonly ok: true; readonly raster: PixelRaster } | { readonly ok: false; readonly message: string };

const spanKey = (y: number, chunkX: number): string => `${y}:${chunkX}`;
const readSpan = (raster: PixelRaster, y: number, chunkX: number): Uint8Array | undefined => raster.spans.get(spanKey(y, chunkX));
function readPixel(raster: PixelRaster, x: number, y: number): PixelRgba {
  const chunkX = Math.floor(x / ARTWORK_PIXEL_SPAN_WIDTH);
  const span = readSpan(raster, y, chunkX);
  if (span === undefined) return [0, 0, 0, 0];
  const at = (x - chunkX * ARTWORK_PIXEL_SPAN_WIDTH) * 4;
  return [span[at]!, span[at + 1]!, span[at + 2]!, span[at + 3]!];
}
/** Visible pixels match; every transparent pixel matches another, ignoring hidden RGB. */
function matchesPixel(left: PixelRgba, right: PixelRgba): boolean {
  return left[3] === right[3] && (left[3] === 0 || (left[0] === right[0] && left[1] === right[1] && left[2] === right[2]));
}
function validRect(rect: unknown): rect is ArtworkPixelRect {
  return Array.isArray(rect) && rect.length === 4 && Number.isSafeInteger(rect[0]) && Number.isSafeInteger(rect[1]) && Number.isSafeInteger(rect[2]) && Number.isSafeInteger(rect[3])
    && rect[2] > 0 && rect[3] > 0 && Number.isSafeInteger(rect[0] + rect[2]) && Number.isSafeInteger(rect[1] + rect[3]);
}

export function createEmptyPixelRaster(): PixelRaster {
  return registerCapturedPixelRaster({ left: 0, top: 0, right: 0, bottom: 0, spans: persistentSpanUpdates(new Map(), new Map()) });
}
export function samplePixelRaster(raster: PixelRaster, x: number, y: number): PixelRgba {
  return readPixel(raster, x, y);
}

export function rasterFromDecoded(picture: DecodedTexture, offset: readonly [number, number]): PixelRasterResult {
  const [x, y] = offset;
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || picture.w < 1 || picture.h < 1
    || Math.abs(x) > 8192 || Math.abs(y) > 8192 || !Number.isSafeInteger(x + picture.w) || !Number.isSafeInteger(y + picture.h)
    || x + picture.w > 16_384 || y + picture.h > 16_384
    || picture.w * picture.h > ARTWORK_PIXEL_MAX_RGBA_BYTES / 4 || picture.rgba.length !== picture.w * picture.h * 4) {
    return { ok: false, message: "The source cel exceeds the bounded pixel raster limits." };
  }
  const rect: ArtworkPixelRect = [x, y, picture.w, picture.h];
  if (spanCount([rect]) > ARTWORK_PIXEL_MAX_SPANS) return { ok: false, message: "The source cel exceeds the captured span limit." };
  const spans = new Map<string, Uint8Array>();
  writeRgba(spans, rect, picture.rgba, "base");
  return { ok: true, raster: registerCapturedPixelRaster({ left: x, top: y, right: x + picture.w, bottom: y + picture.h, spans: persistentSpanUpdates(new Map(), spans) }) };
}

export function pixelRasterToDecoded(raster: PixelRaster): DecodedTexture | null {
  const width = raster.right - raster.left; const height = raster.bottom - raster.top;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width * height > ARTWORK_PIXEL_MAX_RGBA_BYTES / 4) return null;
  const rgba = new Uint8Array(width * height * 4);
  for (const [key, span] of raster.spans) {
    const separator = key.indexOf(":");
    const y = Number(key.slice(0, separator)); const chunkX = Number(key.slice(separator + 1));
    if (!Number.isSafeInteger(y) || !Number.isSafeInteger(chunkX) || span.byteLength !== ARTWORK_PIXEL_SPAN_BYTES) return null;
    const startX = chunkX * ARTWORK_PIXEL_SPAN_WIDTH;
    const left = Math.max(raster.left, startX); const right = Math.min(raster.right, startX + ARTWORK_PIXEL_SPAN_WIDTH);
    if (y < raster.top || y >= raster.bottom || left >= right) continue;
    const sourceOffset = (left - startX) * 4;
    const targetOffset = ((y - raster.top) * width + left - raster.left) * 4;
    rgba.set(span.subarray(sourceOffset, sourceOffset + (right - left) * 4), targetOffset);
  }
  return { w: width, h: height, rgba };
}
export function pixelRasterCanvasView(raster: PixelRaster, width: number, height: number): DecodedTexture | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width * height > ARTWORK_PIXEL_MAX_RGBA_BYTES / 4) return null;
  return { w: width, h: height, rgba: toRgba(raster, [0, 0, width, height]) };
}

export function pixelRasterCrop(raster: PixelRaster, rect: ArtworkPixelRect): DecodedTexture | null {
  if (!validRect(rect) || rect[2] * rect[3] > ARTWORK_PIXEL_MAX_RGBA_BYTES / 4) return null;
  return { w: rect[2], h: rect[3], rgba: toRgba(raster, rect) };
}
/** Capture exact coverage into fixed-width row spans; padding stores old bytes but is never coverage. */
type PixelRasterDraftResult = { readonly ok: true; readonly raster: PixelRaster; readonly writable: Map<string, Uint8Array> } | { readonly ok: false; readonly message: string };
function capturePixelCoverageDraft(raster: PixelRaster, rects: readonly ArtworkPixelRect[]): PixelRasterDraftResult {
  const count = spanCount(rects);
  if (count > ARTWORK_PIXEL_MAX_SPANS || count * ARTWORK_PIXEL_SPAN_BYTES > ARTWORK_PIXEL_MAX_RGBA_BYTES) return { ok: false, message: "Pixel edit exceeds the captured span budget." };
  const writable = new Map<string, Uint8Array>();
  const changedKeys = new Set<string>();
  for (const rect of rects) {
    const [x, y, width, height] = rect;
    const first = Math.floor(x / ARTWORK_PIXEL_SPAN_WIDTH);
    const last = Math.floor((x + width - 1) / ARTWORK_PIXEL_SPAN_WIDTH);
    for (let row = y; row < y + height; row += 1) for (let chunkX = first; chunkX <= last; chunkX += 1) {
      const key = spanKey(row, chunkX);
      if (changedKeys.has(key)) continue;
      changedKeys.add(key);
      const span = readSpan(raster, row, chunkX)?.slice() ?? new Uint8Array(ARTWORK_PIXEL_SPAN_BYTES);
      registerPixelSpanAllocation(span, "changed");
      writable.set(key, span);
    }
  }
  const spans = persistentSpanUpdates(raster.spans, writable);
  return { ok: true, raster: registerCapturedPixelRaster({ ...raster, spans, changedKeys }), writable };
}
export function capturePixelCoverage(raster: PixelRaster, rects: readonly ArtworkPixelRect[]): PixelRasterResult {
  const captured = capturePixelCoverageDraft(raster, rects);
  return captured.ok ? { ok: true, raster: captured.raster } : captured;
}

/** Replace exact covered pixels without allocating a per-pixel history list. */
export function drawPixelOperation(raster: PixelRaster, scope: ArtworkPixelScope, operation: ArtworkPixelOperation, canvasWidth: number, canvasHeight: number): PixelRasterResult {
  if (!isCapturedPixelRaster(raster) || !Number.isSafeInteger(canvasWidth) || !Number.isSafeInteger(canvasHeight) || canvasWidth < 1 || canvasHeight < 1
    || canvasWidth > 8_192 || canvasHeight > 8_192 || typeof scope !== "object" || scope === null
    || (scope.kind !== "rectangle" && scope.kind !== "cells") || typeof operation !== "object" || operation === null) {
    return { ok: false, message: "The pixel operation has invalid canvas or command bounds." };
  }
  const rects = scope.kind === "rectangle" ? [scope.rect] : scope.rects;
  if (!Array.isArray(rects) || rects.length === 0 || rects.length > ARTWORK_PIXEL_MAX_SPANS
    || rects.some((rect) => !validRect(rect) || rect[0] < 0 || rect[1] < 0 || rect[0] + rect[2] > canvasWidth || rect[1] + rect[3] > canvasHeight)) {
    return { ok: false, message: "The selected pixel scope must be positive and wholly inside the canvas." };
  }
  const validColor = (rgba: unknown): rgba is PixelRgba => Array.isArray(rgba) && rgba.length === 4 && rgba.every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 255);
  if ((operation.type === "stroke" && (!["pencil", "eraser"].includes(operation.tool) || !validColor(operation.rgba)))
    || (operation.type === "shape" && (!["line", "rectangle", "rectangle-filled", "ellipse", "ellipse-filled"].includes(operation.tool) || !validColor(operation.rgba)))
    || ((operation.type === "fill" || operation.type === "replace") && !validColor(operation.rgba))
    || !["clear", "stroke", "shape", "fill", "replace", "transform", "copy", "move"].includes(operation.type)) {
    return { ok: false, message: "The pixel operation has an invalid tool or RGBA color." };
  }
  if (operation.type === "transform") {
    const transform = operation.operation;
    const transformNames = ["rotate-90-clockwise", "rotate-180", "rotate-90-counterclockwise", "mirror-horizontal", "flip-vertical", "cut-upper-left", "cut-upper-right", "cut-lower-left", "cut-lower-right", "skew-right-wrap", "skew-left-wrap", "skew-right-broken", "skew-left-broken"];
    if (typeof transform !== "object" || transform === null
      || (transform.type === "transform" && !transformNames.includes(transform.transform))
      || (transform.type === "scroll" && (!["north", "south", "east", "west"].includes(transform.direction) || !Number.isSafeInteger(transform.amount) || transform.amount < 1))
      || (transform.type !== "transform" && transform.type !== "scroll")) return { ok: false, message: "The pixel transform operation is invalid." };
  }
  if (operation.type === "move" || operation.type === "copy") {
    if (!Array.isArray(operation.destination) || operation.destination.length !== 2 || !Number.isSafeInteger(operation.destination[0]) || !Number.isSafeInteger(operation.destination[1])) {
      return { ok: false, message: "The pixel destination is invalid." };
    }
  }
  const bounds = boundsOf(rects);
  if (bounds === null) return { ok: false, message: "The selected pixel scope is empty." };
  const [left, top, width, height] = bounds;
  if (operation.type === "stroke") {
    if (!Array.isArray(operation.points) || operation.points.length > ARTWORK_PIXEL_MAX_SPANS) return { ok: false, message: "The pixel stroke exceeds the point limit." };
    let work = 0;
    for (let index = 0; index < operation.points.length; index += 1) {
      const point = operation.points[index]!;
      if (!Array.isArray(point) || point.length !== 2 || !Number.isSafeInteger(point[0]) || !Number.isSafeInteger(point[1])
        || point[0]! < 0 || point[1]! < 0 || point[0]! >= canvasWidth || point[1]! >= canvasHeight) return { ok: false, message: "The pixel stroke contains a point outside the canvas." };
      if (index > 0) work += Math.max(Math.abs(point[0]! - operation.points[index - 1]![0]!), Math.abs(point[1]! - operation.points[index - 1]![1]!));
      if (work > ARTWORK_PIXEL_MAX_RGBA_BYTES / 4) return { ok: false, message: "The pixel stroke exceeds the bounded work limit." };
    }
  } else if (operation.type === "shape") {
    const points: readonly unknown[] = [operation.start, operation.end];
    if (points.some((point) => !Array.isArray(point) || point.length !== 2 || !Number.isSafeInteger(point[0]) || !Number.isSafeInteger(point[1])
      || point[0] < 0 || point[1] < 0 || point[0] >= canvasWidth || point[1] >= canvasHeight)) return { ok: false, message: "The shape contains a point outside the canvas." };
  }
  let fillCapacity = 0;
  if (operation.type === "fill" || operation.type === "replace") {
    if (!Array.isArray(operation.seed) || operation.seed.length !== 2 || !Number.isSafeInteger(operation.seed[0]) || !Number.isSafeInteger(operation.seed[1])
      || !insideRects(operation.seed[0], operation.seed[1], rects)) return { ok: false, message: "The fill seed is outside the exact selected pixel scope." };
    fillCapacity = rects.reduce((sum, [, , w, h]) => sum + w * h, 0);
    if (operation.type === "fill" && (!Number.isSafeInteger(fillCapacity) || fillCapacity > ARTWORK_PIXEL_MAX_RGBA_BYTES / 4)) return { ok: false, message: "Connected fill exceeds the bounded pixel-work limit." };
  }
  if (operation.type === "transform" && isSquareTransform(operation.operation) && width !== height) {
    return { ok: false, message: "Corner-cut and skew transforms require a square selection." };
  }
  if (operation.type === "transform" && isQuarterTurn(operation.operation)
    && (left + height > canvasWidth || top + width > canvasHeight)) return { ok: false, message: "The rotated selection would extend beyond the canvas." };
  const destinationRects: readonly ArtworkPixelRect[] | null = operation.type === "move" || operation.type === "copy"
    ? (() => {
        const [destinationX, destinationY] = operation.destination;
        if (!Number.isInteger(destinationX) || !Number.isInteger(destinationY) || destinationX < 0 || destinationY < 0 || destinationX + width > canvasWidth || destinationY + height > canvasHeight) return null;
        return rects.map(([x, y, w, h]) => [destinationX + x - left, destinationY + y - top, w, h] as const);
      })()
    : null;
  if ((operation.type === "move" || operation.type === "copy") && destinationRects === null) {
    return { ok: false, message: "The pixel destination would extend beyond the canvas." };
  }
  const budgetRects = destinationRects === null ? rects : [...rects, ...destinationRects];
  const spansNeeded = spanCount(budgetRects);
  if (spansNeeded > ARTWORK_PIXEL_MAX_SPANS || spansNeeded * ARTWORK_PIXEL_SPAN_BYTES > ARTWORK_PIXEL_MAX_RGBA_BYTES) return { ok: false, message: "Pixel edit exceeds the captured span budget." };
  const writable = new Map<string, Uint8Array>();
  const changedKeys = new Set<string>();
  let allocationExceeded = false;
  const get = (x: number, y: number) => readPixel(raster, x, y);
  const write = (x: number, y: number, rgba: PixelRgba, area: readonly ArtworkPixelRect[] | null) => {
    if (area !== null && !insideRects(x, y, area)) return;
    const chunkX = Math.floor(x / ARTWORK_PIXEL_SPAN_WIDTH);
    const key = spanKey(y, chunkX);
    const at = (x - chunkX * ARTWORK_PIXEL_SPAN_WIDTH) * 4;
    const span = writable.get(key);
    const original = span ?? readSpan(raster, y, chunkX);
    if ((original?.[at] ?? 0) === rgba[0] && (original?.[at + 1] ?? 0) === rgba[1]
      && (original?.[at + 2] ?? 0) === rgba[2] && (original?.[at + 3] ?? 0) === rgba[3]) return;
    let destination = span;
    if (destination === undefined) {
      if (writable.size + 1 > ARTWORK_PIXEL_MAX_SPANS || (writable.size + 1) * ARTWORK_PIXEL_SPAN_BYTES > ARTWORK_PIXEL_MAX_RGBA_BYTES) {
        allocationExceeded = true;
        return;
      }
      destination = original?.slice() ?? new Uint8Array(ARTWORK_PIXEL_SPAN_BYTES);
      registerPixelSpanAllocation(destination, "changed");
      writable.set(key, destination);
      changedKeys.add(key);
    }
    destination[at] = rgba[0]; destination[at + 1] = rgba[1]; destination[at + 2] = rgba[2]; destination[at + 3] = rgba[3];
  };
  if (operation.type === "clear") {
    forEachPixel(rects, (x, y) => { const rgba = get(x, y); write(x, y, [rgba[0], rgba[1], rgba[2], 0], null); });
  }
  else if (operation.type === "stroke") {
    for (let i = 0; i < operation.points.length; i += 1) {
      const point = operation.points[i]!;
      const erase = (x: number, y: number) => {
        if (operation.tool !== "eraser") write(x, y, operation.rgba, rects);
        else { const rgba = get(x, y); write(x, y, [rgba[0], rgba[1], rgba[2], 0], rects); }
      };
      if (i === 0) erase(point[0], point[1]);
      else for (const [x, y] of linePixels(operation.points[i - 1]![0], operation.points[i - 1]![1], point[0], point[1])) erase(x, y);
    }
  }
  else if (operation.type === "shape") {
    const [x0, y0] = operation.start; const [x1, y1] = operation.end;
    const rect = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0) + 1, h: Math.abs(y1 - y0) + 1 };
    if (operation.tool === "ellipse-filled") {
      const rows = new Map<number, [number, number]>();
      for (const [x, y] of ellipsePixels(rect, false)) {
        const row = rows.get(y);
        if (row === undefined) rows.set(y, [x, x]);
        else { row[0] = Math.min(row[0], x); row[1] = Math.max(row[1], x); }
      }
      for (const [y, [startX, endX]] of rows) for (let x = startX; x <= endX; x += 1) write(x, y, operation.rgba, rects);
    } else {
      const pixels = operation.tool === "line" ? linePixels(x0, y0, x1, y1)
        : operation.tool === "rectangle" ? rectOutlinePixels(rect)
        : operation.tool === "ellipse" ? ellipsePixels(rect, false) : null;
      if (pixels === null) forEachPixel([[rect.x, rect.y, rect.w, rect.h]], (x, y) => write(x, y, operation.rgba, rects));
      else for (const [x, y] of pixels) write(x, y, operation.rgba, rects);
    }
  }
  else if (operation.type === "fill" || operation.type === "replace") {
    const seed = get(operation.seed[0], operation.seed[1]);
    if (operation.type === "replace") {
      forEachPixel(rects, (x, y) => { if (matchesPixel(get(x, y), seed)) write(x, y, operation.rgba, null); });
    } else {
      const queue = new Uint32Array(fillCapacity);
      const visited = new Uint8Array(Math.ceil(canvasWidth * canvasHeight / 8));
      let read = 0; let writeAt = 0;
      const enqueue = (x: number, y: number): void => {
        if (x < 0 || y < 0 || x >= canvasWidth || y >= canvasHeight || !insideRects(x, y, rects) || !matchesPixel(get(x, y), seed)) return;
        const pixel = y * canvasWidth + x;
        const byte = pixel >>> 3; const mask = 1 << (pixel & 7);
        if ((visited[byte]! & mask) !== 0) return;
        visited[byte] = visited[byte]! | mask;
        queue[writeAt++] = pixel;
      };
      enqueue(operation.seed[0], operation.seed[1]);
      while (read < writeAt) {
        const pixel = queue[read++]!;
        const x = pixel % canvasWidth; const y = Math.floor(pixel / canvasWidth);
        write(x, y, operation.rgba, null);
        enqueue(x - 1, y); enqueue(x + 1, y); enqueue(x, y - 1); enqueue(x, y + 1);
      }
    }
  } else if (operation.type === "transform") {
    const transform = operation.operation;
    if (transform.type === "scroll" && (!Number.isSafeInteger(transform.amount) || transform.amount < 1)) {
      return { ok: false, message: "The pixel scroll amount is invalid." };
    }
    const square = Math.max(width, height);
    const destinationArea: readonly ArtworkPixelRect[] = isQuarterTurn(transform) ? [[left, top, height, width]] : [[left, top, width, height]];
    forEachPixel(rects, (x, y) => { const rgba = get(x, y); write(x, y, [rgba[0], rgba[1], rgba[2], 0], null); });
    forEachPixel(rects, (x, y) => {
      const localX = x - left; const localY = y - top;
      let destinationX: number; let destinationY: number;
      if (transform.type === "scroll") {
        const offset = transform.amount;
        destinationX = localX; destinationY = localY;
        if (transform.direction === "north") destinationY = (localY - offset % height + height) % height;
        else if (transform.direction === "south") destinationY = (localY + offset) % height;
        else if (transform.direction === "east") destinationX = (localX + offset) % width;
        else destinationX = (localX - offset % width + width) % width;
      } else {
        switch (transform.transform) {
          case "rotate-90-clockwise": destinationX = height - 1 - localY; destinationY = localX; break;
          case "rotate-90-counterclockwise": destinationX = localY; destinationY = width - 1 - localX; break;
          case "rotate-180": destinationX = width - 1 - localX; destinationY = height - 1 - localY; break;
          case "mirror-horizontal": destinationX = width - 1 - localX; destinationY = localY; break;
          case "flip-vertical": destinationX = localX; destinationY = height - 1 - localY; break;
          case "cut-upper-left": if (localX + localY < square - 1) return; destinationX = localX; destinationY = localY; break;
          case "cut-upper-right": if (localX > localY) return; destinationX = localX; destinationY = localY; break;
          case "cut-lower-left": if (localX < localY) return; destinationX = localX; destinationY = localY; break;
          case "cut-lower-right": if (localX + localY > square - 1) return; destinationX = localX; destinationY = localY; break;
          case "skew-right-wrap": destinationX = (localX + localY) % width; destinationY = localY; break;
          case "skew-left-wrap": destinationX = (localX - localY + width) % width; destinationY = localY; break;
          case "skew-right-broken": destinationX = localX + localY; if (destinationX >= width) return; destinationY = localY; break;
          case "skew-left-broken": destinationX = localX - localY; if (destinationX < 0) return; destinationY = localY; break;
          default: return;
        }
      }
      write(left + destinationX, top + destinationY, get(x, y), destinationArea);
      return !allocationExceeded;
    });
  } else if (operation.type === "copy" || operation.type === "move") {
    const destinationArea: readonly ArtworkPixelRect[] = [[operation.destination[0], operation.destination[1], width, height]];
    if (operation.type === "move") forEachPixel(rects, (x, y) => { const rgba = get(x, y); write(x, y, [rgba[0], rgba[1], rgba[2], 0], null); });
    forEachPixel(rects, (x, y) => write(operation.destination[0] + x - left, operation.destination[1] + y - top, get(x, y), destinationArea));
  }
  if (allocationExceeded) {
    return { ok: false, message: "Pixel edit exceeds the captured span budget." };
  }
  return finishPixelEdit(raster, persistentSpanUpdates(raster.spans, writable), changedKeys);
}

function finishPixelEdit(raster: PixelRaster, spans: ReadonlyMap<string, Uint8Array>, changedKeys: ReadonlySet<string>): PixelRasterResult {
  const changed = changedPixelBounds(raster, spans, changedKeys);
  const hasOriginal = raster.right > raster.left && raster.bottom > raster.top;
  const resultLeft = changed === null ? raster.left : hasOriginal ? Math.min(raster.left, changed.left) : changed.left;
  const resultTop = changed === null ? raster.top : hasOriginal ? Math.min(raster.top, changed.top) : changed.top;
  const resultRight = changed === null ? raster.right : hasOriginal ? Math.max(raster.right, changed.right) : changed.right;
  const resultBottom = changed === null ? raster.bottom : hasOriginal ? Math.max(raster.bottom, changed.bottom) : changed.bottom;
  if (!Number.isSafeInteger(resultLeft) || !Number.isSafeInteger(resultTop) || !Number.isSafeInteger(resultRight) || !Number.isSafeInteger(resultBottom)
    || resultLeft < -8_192 || resultTop < -8_192 || resultRight > 16_384 || resultBottom > 16_384
    || resultRight - resultLeft > 8_192 || resultBottom - resultTop > 8_192) return { ok: false, message: "The pixel operation would exceed the bounded signed artwork extent." };
  return { ok: true, raster: registerCapturedPixelRaster({ left: resultLeft, top: resultTop, right: resultRight, bottom: resultBottom, spans, changedKeys }) };
}

/** Exact bounds of pixels that differ from the input, so untouched selection space never enlarges a cel. */
function changedPixelBounds(
  before: PixelRaster,
  spans: ReadonlyMap<string, Uint8Array>,
  keys: ReadonlySet<string>,
): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null {
  let left = Infinity; let top = Infinity; let right = -Infinity; let bottom = -Infinity;
  for (const key of keys) {
    const after = spans.get(key);
    if (after === undefined) continue;
    const separator = key.indexOf(":");
    const y = Number(key.slice(0, separator)); const chunkX = Number(key.slice(separator + 1));
    if (!Number.isSafeInteger(y) || !Number.isSafeInteger(chunkX)) continue;
    const original = readSpan(before, y, chunkX);
    const originX = chunkX * ARTWORK_PIXEL_SPAN_WIDTH;
    for (let at = 0; at < ARTWORK_PIXEL_SPAN_BYTES; at += 4) {
      if ((original?.[at] ?? 0) === after[at] && (original?.[at + 1] ?? 0) === after[at + 1]
        && (original?.[at + 2] ?? 0) === after[at + 2] && (original?.[at + 3] ?? 0) === after[at + 3]) continue;
      const x = originX + at / 4;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return left === Infinity ? null : { left, top, right: right + 1, bottom: bottom + 1 };
}

function insideRects(x: number, y: number, rects: readonly ArtworkPixelRect[]): boolean { return rects.some(([left, top, width, height]) => x >= left && y >= top && x < left + width && y < top + height); }
function forEachPixel(rects: readonly ArtworkPixelRect[], visit: (x: number, y: number) => boolean | void): void { for (const [x, y, width, height] of rects) for (let row = y; row < y + height; row += 1) for (let column = x; column < x + width; column += 1) { if (visit(column, row) === false) return; } }
function boundsOf(rects: readonly ArtworkPixelRect[]): ArtworkPixelRect | null { if (rects.length === 0) return null; let left = Infinity; let top = Infinity; let right = -Infinity; let bottom = -Infinity; for (const [x, y, width, height] of rects) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + width); bottom = Math.max(bottom, y + height); } return [left, top, right - left, bottom - top]; }
function isSquareTransform(operation: TilesetArtTransformOperation): boolean { return operation.type === "transform" && ["cut-upper-left", "cut-upper-right", "cut-lower-left", "cut-lower-right", "skew-right-wrap", "skew-left-wrap", "skew-right-broken", "skew-left-broken"].includes(operation.transform); }
function isQuarterTurn(operation: TilesetArtTransformOperation): boolean { return operation.type === "transform" && (operation.transform === "rotate-90-clockwise" || operation.transform === "rotate-90-counterclockwise"); }
function spanCount(rects: readonly ArtworkPixelRect[]): number {
  const spans = new Set<string>();
  for (const [x, y, width, height] of rects) {
    if (!validRect([x, y, width, height])) return Infinity;
    const first = Math.floor(x / ARTWORK_PIXEL_SPAN_WIDTH); const last = Math.floor((x + width - 1) / ARTWORK_PIXEL_SPAN_WIDTH);
    for (let row = y; row < y + height; row += 1) for (let chunkX = first; chunkX <= last; chunkX += 1) {
      spans.add(spanKey(row, chunkX));
      if (spans.size > ARTWORK_PIXEL_MAX_SPANS) return spans.size;
    }
  }
  return spans.size;
}

export function applyPixelEffect(raster: PixelRaster, rect: ArtworkPixelRect, effect: ArtworkPixelEffect, overlay: ArtworkEffectRaster | null = null): PixelRasterResult {
  if (!isCapturedPixelRaster(raster) || !validRect(rect) || rect[2] * rect[3] > ARTWORK_PIXEL_MAX_EFFECT_PIXELS
    || spanCount([rect]) > ARTWORK_PIXEL_MAX_SPANS) return { ok: false, message: "The effect region exceeds the pixel work budget." };
  const [, , width, height] = rect;
  const finite = (...values: number[]): boolean => values.every(Number.isFinite);
  if (typeof effect !== "object" || effect === null) return { ok: false, message: "The pixel effect is invalid." };
  switch (effect.kind) {
    case "overlay":
      if (!finite(effect.opacity) || overlay === null || overlay.width !== width || overlay.height !== height
        || !Number.isSafeInteger(overlay.pixels.length) || overlay.pixels.length < width * height * 4) return { ok: false, message: "The overlay source dimensions or opacity are invalid." };
      break;
    case "shade": if (!finite(effect.red, effect.green, effect.blue)) return { ok: false, message: "The shade effect is invalid." }; break;
    case "grayscale": break;
    case "blur": if (!finite(effect.radius)) return { ok: false, message: "The blur effect is invalid." }; break;
    case "motion-blur": if (!finite(effect.angle, effect.length)) return { ok: false, message: "The motion blur effect is invalid." }; break;
    case "shadow":
      if (!finite(effect.angle, effect.length, effect.strength) || !Array.isArray(effect.blockers) || effect.blockers.length > ARTWORK_PIXEL_MAX_SPANS
        || effect.blockers.some((point) => !Array.isArray(point) || point.length !== 2 || !Number.isSafeInteger(point[0]) || !Number.isSafeInteger(point[1]))) {
        return { ok: false, message: "The shadow effect is invalid or exceeds its blocker limit." };
      }
      break;
    case "texture": if (!Number.isSafeInteger(effect.seed) || !finite(effect.amount)) return { ok: false, message: "The texture effect is invalid." }; break;
    case "pattern": if (!finite(effect.coverage)) return { ok: false, message: "The pattern effect is invalid." }; break;
    default: return { ok: false, message: "The pixel effect is unsupported." };
  }
  const before = toRgba(raster, rect);
  const after = applyArtworkEffect({ width, height, pixels: before }, effect.kind === "overlay" ? { ...effect, source: overlay! } : effect);
  for (let at = 0; at < after.length; at += 4) {
    if (after[at + 3] !== 0) continue;
    after[at] = before[at]!;
    after[at + 1] = before[at + 1]!;
    after[at + 2] = before[at + 2]!;
  }
  const captured = capturePixelCoverageDraft(raster, [rect]);
  if (!captured.ok) return captured;
  writeRgba(captured.writable, rect, after);
  return finishPixelEdit(raster, captured.raster.spans, captured.raster.changedKeys!);
}
function toRgba(raster: PixelRaster, rect: ArtworkPixelRect): Uint8Array { const [x, y, width, height] = rect; const output = new Uint8Array(width * height * 4); for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) { const color = readPixel(raster, x + column, y + row); const at = (row * width + column) * 4; output.set(color, at); } return output; }
function writeRgba(spans: Map<string, Uint8Array>, rect: ArtworkPixelRect, rgba: Uint8Array, allocationKind: PixelSpanAllocationKind = "changed"): void { const [x, y, width, height] = rect; for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) { const chunkX = Math.floor((x + column) / ARTWORK_PIXEL_SPAN_WIDTH); const key = spanKey(y + row, chunkX); let span = spans.get(key); if (span === undefined) { span = new Uint8Array(ARTWORK_PIXEL_SPAN_BYTES); registerPixelSpanAllocation(span, allocationKind); spans.set(key, span); } const src = (row * width + column) * 4; const dest = ((x + column) - chunkX * ARTWORK_PIXEL_SPAN_WIDTH) * 4; span.set(rgba.subarray(src, src + 4), dest); } }
