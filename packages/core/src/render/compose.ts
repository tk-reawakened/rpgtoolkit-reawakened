import type { DecodedTexture } from "../formats/image/model.ts";
import { assetKey } from "../formats/resolver/resolver.ts";
import { frameAt } from "../time/index.ts";
import type { AssetKey } from "../ports/keys.ts";
import type { DrawCommand, DrawList, Rect, Rgb, Tint } from "../ports/draw.ts";
import { addTint, ambientTint, cellTint } from "./shade.ts";
import { coordLayout, ISO_TILE_HEIGHT, ISO_TILE_WIDTH, isIsometric, pixelToTile, tileToPixel, type CoordLayout } from "../world/coords.ts";
import { createRectIndex, type RectIndex, type RectIndexStats } from "./rect-index.ts";
import type {
  WorldBoard,
  WorldImage,
  WorldImageCell,
  WorldLayer,
  WorldPoint,
  WorldTile,
  WorldVector,
} from "../world/model.ts";

const TILE_SIZE = 32;
const NO_TINT: Tint = { r: 0, g: 0, b: 0 };
const TILE_KEY: Rgb = { r: 0, g: 1, b: 2 };
const DEFAULT_SPRITE_KEY: Rgb = { r: 255, g: 255, b: 255 };

export type BoardBlit = {
  readonly asset: AssetKey;
  readonly src: Rect;
  readonly dst: Rect;
  readonly key?: Rgb | null;
  readonly tint?: Tint;
  readonly alpha?: number;
  readonly blend?: "normal" | "additive" | "translucent";
  readonly iso2d?: boolean;
};

export type SpriteFrame = {
  /** GIF frames use a content-derived private key for their decoded page texture. */
  readonly asset?: AssetKey;
  readonly file?: string;
  readonly tile?: number | null;
  readonly src?: Rect;
  /** Where a tile frame's cell sits inside the frame canvas; absent when a picture fills the canvas (E-54). */
  readonly dst?: Rect;
  readonly width?: number;
  readonly height?: number;
  readonly anchorX?: number;
  readonly anchorY?: number;
  /** Absent inherits the instance key; explicit null disables additional colour-key exclusion. */
  readonly transparent?: Rgb | null;
  readonly tint?: Tint;
};

export type SpriteDraw = {
  readonly id: string;
  readonly key: string;
  readonly layer: number;
  readonly x: number;
  readonly y: number;
  readonly drawId: number;
  readonly frame?: SpriteFrame;
  readonly phase?: number;
  readonly translucency?: number;
  readonly blend?: "normal" | "additive" | "translucent";
  readonly prev?: readonly [number, number] | { readonly x: number; readonly y: number };
  /** Walk glide: draw from `from` toward (x, y) over `span` ticks, `elapsed` of which have passed (presentation only). */
  readonly glide?: { readonly from: { readonly x: number; readonly y: number }; readonly elapsed: number; readonly span: number };
  readonly under?: readonly number[];
  readonly collisionBase?: readonly WorldPoint[];

  readonly asset?: AssetKey;
  readonly file?: string;
  readonly tile?: number | null;
  readonly src?: Rect;
  readonly width?: number;
  readonly height?: number;
  /** Absent uses the legacy frame-kind key; explicit null disables additional colour-key exclusion. */
  readonly transparent?: Rgb | null;
  readonly tint?: Tint;
  readonly alpha?: number;
};

export type BoardView = {
  readonly board: WorldBoard;
  readonly tick: number;
  readonly camera: { readonly x: number; readonly y: number };
  readonly viewport: { readonly width: number; readonly height: number };
  /** A viewport carved from a full-board composition keeps parallax in the full-board coordinate space. */
  readonly parallax?: {
    readonly camera: { readonly x: number; readonly y: number };
    readonly viewport: { readonly width: number; readonly height: number };
  };
  readonly alpha: number;
  readonly include: { readonly shading: boolean; readonly images: boolean; readonly sprites: boolean };
  /** Decoded textures are supplied by the core asset cache, never read here; missing tile textures use conservative E-31 coverage. */
  readonly assets?: ReadonlyMap<AssetKey, DecodedTexture>;
  /** Runtime layer edits replace the board's saved layer list for this frame. */
  readonly layers?: readonly WorldLayer[];
  /** Sprites to render in strict layer and screen-space Y order. */
  readonly sprites?: readonly SpriteDraw[];
  /** Additional image commands supplied by a presentation owner. */
  readonly blits?: readonly BoardBlit[];
  /** Script ambient is summed with board ambient once per tile blit (E-17). */
  readonly globalAmbient?: Tint;
  /** `spriteTranslucency(percent)`: how visible a sprite stays under higher-layer tiles (E-31). Absent means the original default, 50. */
  readonly spriteTranslucency?: number;
  /** Diagnostics sink: counts E-31 image candidates tested, so budgets can be asserted without timing. */
  readonly stats?: RectIndexStats;
};

function visible(rect: Rect, viewport: { readonly width: number; readonly height: number }): boolean {
  return rect.w > 0 && rect.h > 0 && rect.x + rect.w > 0 && rect.y + rect.h > 0 && rect.x < viewport.width && rect.y < viewport.height;
}

function edgesIntersect(
  x1: number, y1: number, x2: number, y2: number,
  x3: number, y3: number, x4: number, y4: number,
): boolean {
  const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (d === 0) return false;
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d;
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

function pointInPolygon(px: number, py: number, points: readonly WorldPoint[]): boolean {
  let inside = false;
  const count = points.length;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const p1 = points[i]!;
    const p2 = points[j]!;
    if ((p1.y > py) !== (p2.y > py)) {
      const xIntersect = p1.x + ((py - p1.y) * (p2.x - p1.x)) / (p2.y - p1.y);
      if (px < xIntersect) inside = !inside;
    }
  }
  return inside;
}

function polygonIntersectsRect(points: readonly WorldPoint[], rect: Rect): boolean {
  if (points.length < 3 || rect.w <= 0 || rect.h <= 0) return false;
  const rx1 = rect.x;
  const ry1 = rect.y;
  const rx2 = rect.x + rect.w;
  const ry2 = rect.y + rect.h;

  for (const p of points) {
    if (p.x >= rx1 && p.x <= rx2 && p.y >= ry1 && p.y <= ry2) return true;
  }

  if (
    pointInPolygon(rx1, ry1, points) ||
    pointInPolygon(rx2, ry1, points) ||
    pointInPolygon(rx1, ry2, points) ||
    pointInPolygon(rx2, ry2, points)
  ) {
    return true;
  }

  const count = points.length;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const p1 = points[i]!;
    const p2 = points[j]!;
    if (
      edgesIntersect(p1.x, p1.y, p2.x, p2.y, rx1, ry1, rx2, ry1) ||
      edgesIntersect(p1.x, p1.y, p2.x, p2.y, rx1, ry2, rx2, ry2) ||
      edgesIntersect(p1.x, p1.y, p2.x, p2.y, rx1, ry1, rx1, ry2) ||
      edgesIntersect(p1.x, p1.y, p2.x, p2.y, rx2, ry1, rx2, ry2)
    ) {
      return true;
    }
  }
  return false;
}

function polygonScanlineSpans(points: readonly WorldPoint[], y: number): Array<[number, number]> {
  if (points.length < 3) return [];
  const yVal = y + 0.5;
  const intercepts: number[] = [];
  const count = points.length;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const p1 = points[i]!;
    const p2 = points[j]!;
    if ((p1.y > yVal) !== (p2.y > yVal)) {
      const x = p1.x + ((yVal - p1.y) * (p2.x - p1.x)) / (p2.y - p1.y);
      intercepts.push(Math.round(x));
    }
  }
  if (intercepts.length < 2) return [];
  intercepts.sort((a, b) => a - b);
  const spans: Array<[number, number]> = [];
  for (let i = 0; i < intercepts.length - 1; i += 2) {
    const x1 = intercepts[i]!;
    const x2 = intercepts[i + 1]!;
    if (x2 > x1) spans.push([x1, x2]);
  }
  return spans;
}

function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length <= 1) return intervals;
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [[intervals[0]![0], intervals[0]![1]]];
  for (let i = 1; i < intervals.length; i += 1) {
    const last = merged[merged.length - 1]!;
    const curr = intervals[i]!;
    if (curr[0] <= last[1]) {
      last[1] = Math.max(last[1], curr[1]);
    } else {
      merged.push([curr[0], curr[1]]);
    }
  }
  return merged;
}

function spritePosition(
  sprite: SpriteDraw,
  alpha: number,
): { readonly x: number; readonly y: number } {
  if (sprite.glide !== undefined && sprite.glide.span > 1) {
    const t = Math.max(0, Math.min(1, (sprite.glide.elapsed + alpha) / sprite.glide.span));
    return { x: sprite.glide.from.x + (sprite.x - sprite.glide.from.x) * t, y: sprite.glide.from.y + (sprite.y - sprite.glide.from.y) * t };
  }
  if (sprite.prev === undefined) return { x: sprite.x, y: sprite.y };
  const prev = sprite.prev;
  let prevX = sprite.x;
  let prevY = sprite.y;
  if ("x" in prev) {
    prevX = prev.x;
    prevY = prev.y;
  } else {
    prevX = prev[0] ?? sprite.x;
    prevY = prev[1] ?? sprite.y;
  }
  return {
    x: prevX + (sprite.x - prevX) * alpha,
    y: prevY + (sprite.y - prevY) * alpha,
  };
}

function sortSprites(
  sprites: readonly SpriteDraw[],
  alpha: number,
  cameraY: number,
): SpriteDraw[] {
  return [...sprites].sort((a, b) => {
    if (a.layer !== b.layer) return a.layer - b.layer;
    const aY = spritePosition(a, alpha).y - cameraY;
    const bY = spritePosition(b, alpha).y - cameraY;
    if (aY !== bY) return aY - bY;
    if (a.drawId !== b.drawId) return a.drawId - b.drawId;
    return a.id.localeCompare(b.id);
  });
}

type UnderImage = { readonly blit: BlitCommand; readonly texture: DecodedTexture };
type UnderImageCache = { images?: ReadonlyMap<number, readonly UnderImage[]> | null };

/** Resolve each visible normal image once, and only when a sprite activates an under region. */
function underImagesForView(board: WorldBoard, view: BoardView): ReadonlyMap<number, readonly UnderImage[]> | null {
  let images: Map<number, UnderImage[]> | null = null;
  if (board.images === undefined) return images;
  for (const image of board.images) {
    if (image.drawType !== 0 || image.cells !== undefined) continue;
    const source = textureFor(view.assets, image.file, image.asset);
    if (source === null) continue;
    const blit = imageCommand(image, board, source.texture, source.key, view.camera, view.viewport, view.parallax);
    if (blit === null || blit.dst.w !== blit.src.w || blit.dst.h !== blit.src.h) continue;
    images ??= new Map();
    let layer = images.get(image.layer);
    if (layer === undefined) { layer = []; images.set(image.layer, layer); }
    layer.push({ blit, texture: source.texture });
  }
  return images;
}

/** Whether a source blit paints this destination pixel under the rasterizer's key/alpha rules. */
function blitPixelDrawn(blit: BlitCommand, texture: DecodedTexture, x: number, y: number, sourceOffset: number): boolean {
  const sourceX = blit.src.x + Math.floor((x - blit.dst.x) * blit.src.w / blit.dst.w) + sourceOffset;
  const sourceY = blit.src.y + Math.floor((y - blit.dst.y) * blit.src.h / blit.dst.h);
  const offset = (sourceY * texture.w + sourceX) * 4;
  const key = blit.key;
  const r = texture.rgba[offset];
  const g = texture.rgba[offset + 1];
  const b = texture.rgba[offset + 2];
  return (texture.rgba[offset + 3] ?? 0) !== 0
    && (key === null || r !== key.r || g !== key.g || b !== key.b);
}

/** Add actual sampled blit pixels on one destination scanline; keyed and zero-alpha pixels do not cover. */
function addImageCoverage(
  spans: Array<[number, number]>,
  blit: BlitCommand,
  texture: DecodedTexture,
  screenY = blit.dst.y,
  clipLeft = blit.dst.x,
  clipRight = blit.dst.x + blit.dst.w,
  sourceOffset = 0,
): void {
  const left = Math.max(blit.dst.x, clipLeft);
  const right = Math.min(blit.dst.x + blit.dst.w, clipRight);
  if (screenY < blit.dst.y || screenY >= blit.dst.y + blit.dst.h || right <= left) return;
  let start = -1;
  for (let x = left; x < right; x += 1) {
    const drawn = blitPixelDrawn(blit, texture, x, screenY, sourceOffset);
    if (drawn && start < 0) start = x;
    if (!drawn && start >= 0) { spans.push([start, x]); start = -1; }
  }
  if (start >= 0) spans.push([start, right]);
}

function emitUnderVectorRedraw(
  commands: DrawCommand[],
  sprite: SpriteDraw,
  board: WorldBoard,
  view: BoardView,
  layers: readonly WorldLayer[],
  boardLeft: number,
  boardTop: number,
  spriteW: number,
  spriteH: number,
  worldX: number,
  worldY: number,
  imageCache: UnderImageCache | undefined,
  covered?: Rect[],
): void {
  const vectors = board.vectors;
  if (vectors === undefined || vectors.length === 0) return;

  const frameRect: Rect = { x: boardLeft, y: boardTop, w: spriteW, h: spriteH };
  const collisionRect: Rect = {
    x: Math.round(worldX) - 15,
    y: Math.round(worldY) - 15,
    w: 31,
    h: 16,
  };

  const activeVectors: WorldVector[] = [];
  for (const v of vectors) {
    if (v.type !== 2 || v.points.length < 3) continue;
    const coversLower = (v.attributes & 2) !== 0;
    if (coversLower ? sprite.layer > v.layer : sprite.layer !== v.layer) continue;
    const frameTrigger = (v.attributes & 4) !== 0;
    const testRect = frameTrigger ? frameRect : collisionRect;
    if (polygonIntersectsRect(v.points, testRect)) {
      activeVectors.push(v);
    }
  }

  if (activeVectors.length === 0) return;

  let maxLayer = 0;
  for (const v of activeVectors) {
    if (v.layer > maxLayer) maxLayer = v.layer;
  }
  if (imageCache !== undefined && imageCache.images === undefined) imageCache.images = underImagesForView(board, view);
  const images = imageCache?.images ?? null;
  const frameDstLeft = boardLeft - view.camera.x;
  const frameDstRight = frameDstLeft + spriteW;
  // Promoted floor tile redraw is still 2D-only; normal-position images can be sliced in every projection.
  const redrawTiles = !isIsometric(coordLayout(board.coordType));
  const promotedLayers = redrawTiles || images !== null ? maxLayer : 0;

  for (let row = 0; row < spriteH; row += 1) {
    const y = boardTop + row;
    const dstY = y - view.camera.y;
    if (dstY < 0 || dstY >= view.viewport.height) continue;
    const coveredAtStart = covered?.length ?? 0;
    let imageCoverage: Array<[number, number]> | undefined;

    const bgIntervals: Array<[number, number]> = [];
    for (const v of activeVectors) {
      if ((v.attributes & 1) !== 0) {
        const spans = polygonScanlineSpans(v.points, y);
        for (const [x1, x2] of spans) {
          const cx1 = Math.max(x1, boardLeft);
          const cx2 = Math.min(x2, boardLeft + spriteW);
          if (cx2 > cx1) bgIntervals.push([cx1, cx2]);
        }
      }
    }
    const mergedBg = mergeIntervals(bgIntervals);
    for (const [spanX1, spanX2] of mergedBg) {
      const spanW = spanX2 - spanX1;
      const dstX = spanX1 - view.camera.x;
      if (visible({ x: dstX, y: dstY, w: spanW, h: 1 }, view.viewport)) {
        commands.push({
          kind: "rect",
          rect: { x: dstX, y: dstY, w: spanW, h: 1 },
          rgb: board.background,
          filled: true,
        });
        covered?.push({ x: dstX, y: dstY, w: spanW, h: 1 });
      }
    }

    for (let layerNum = 1; layerNum <= promotedLayers; layerNum += 1) {
      const layerIdx = layerNum - 1;
      const layer = layers[layerIdx];
      const layerImages = images?.get(layerNum);
      if ((!redrawTiles || layer === undefined) && layerImages === undefined) continue;

      const layerIntervals: Array<[number, number]> = [];
      for (const v of activeVectors) {
        const coversLower = (v.attributes & 2) !== 0;
        const promotes = coversLower ? layerNum <= v.layer : layerNum === v.layer;
        if (promotes) {
          const spans = polygonScanlineSpans(v.points, y);
          for (const [x1, x2] of spans) {
            const cx1 = Math.max(x1, boardLeft);
            const cx2 = Math.min(x2, boardLeft + spriteW);
            if (cx2 > cx1) layerIntervals.push([cx1, cx2]);
          }
        }
      }

      const merged = mergeIntervals(layerIntervals);
      for (const [spanX1, spanX2] of merged) {
        if (!redrawTiles || layer === undefined) continue;
        const tileXStart = Math.floor(spanX1 / TILE_SIZE);
        const tileXEnd = Math.floor((spanX2 - 1) / TILE_SIZE);
        const tileY = Math.floor(y / TILE_SIZE);
        if (tileY < 0 || tileY >= board.sizeY) continue;

        for (let tx = tileXStart; tx <= tileXEnd; tx += 1) {
          if (tx < 0 || tx >= board.sizeX) continue;
          const tile = layer.tiles[tileY * board.sizeX + tx];
          if (tile === null || tile === undefined) continue;
          const selected = selectedTile(tile, view.tick);
          if (selected === null) continue;
          const tileLeft = tx * TILE_SIZE;
          const subX1 = Math.max(spanX1, tileLeft);
          const subX2 = Math.min(spanX2, tileLeft + TILE_SIZE);
          const subW = subX2 - subX1;
          if (subW <= 0) continue;
          const srcX = subX1 - tileLeft;
          const srcY = y - tileY * TILE_SIZE;
          const dstX = subX1 - view.camera.x;
          if (!visible({ x: dstX, y: dstY, w: subW, h: 1 }, view.viewport)) continue;
          covered?.push({ x: dstX, y: dstY, w: subW, h: 1 });
          commands.push({
            kind: "blit",
            source: { asset: selected.asset, tile: selected.tile },
            src: { x: srcX, y: srcY, w: subW, h: 1 },
            dst: { x: dstX, y: dstY, w: subW, h: 1 },
            key: TILE_KEY,
            tint: tileTint(board, layerNum, tx, tileY, view.include.shading, view.globalAmbient, selected.tint),
            alpha: 255,
            blend: "normal",
            iso2d: false,
          });
        }
      }
      if (layerImages !== undefined) {
        for (const { blit, texture } of layerImages) {
          if (dstY < blit.dst.y || dstY >= blit.dst.y + blit.dst.h || blit.dst.x >= frameDstRight || blit.dst.x + blit.dst.w <= frameDstLeft) continue;
          for (const [start, end] of merged) {
            const rowImage = clipBlit(blit, { x: start - view.camera.x, y: dstY, w: end - start, h: 1 });
            if (rowImage === null || !visible(rowImage.dst, view.viewport)) continue;
            commands.push(rowImage);
            if (covered !== undefined) addImageCoverage(imageCoverage ??= [], rowImage, texture);
          }
        }
      }
    }
    if (covered !== undefined && imageCoverage !== undefined && imageCoverage.length > 0) {
      // This row can be covered by tiles/background and several images. Blend the sprite just once per pixel.
      for (let i = coveredAtStart; i < covered.length; i += 1) {
        const { x, w } = covered[i]!;
        imageCoverage.push([x, x + w]);
      }
      covered.length = coveredAtStart;
      for (const [x, end] of mergeIntervals(imageCoverage)) covered.push({ x, y: dstY, w: end - x, h: 1 });
    }
  }
}

function emitSprite(
  commands: DrawCommand[],
  sprite: SpriteDraw,
  board: WorldBoard,
  view: BoardView,
  layers: readonly WorldLayer[],
  imageCache: UnderImageCache | undefined,
  redrawUnder = true,
): void {
  const pos = spritePosition(sprite, view.alpha);
  const worldX = pos.x;
  const worldY = pos.y;

  let width = sprite.frame?.width ?? sprite.width;
  let height = sprite.frame?.height ?? sprite.height;

  const file = sprite.frame?.file ?? sprite.file;
  const explicitAsset = sprite.frame?.asset ?? sprite.asset;
  const frameTile = sprite.frame?.tile ?? sprite.tile;
  // A frame that names a tile (an animation frame such as `char.tst1`) is that tile, not the whole asset: an
  // `.anm` frame's picture is a cell of a tileset or tile bitmap, and the texture path would blit the entire
  // strip (docs/spec/formats/animation.md, E-54).
  const tileFrame = frameTile !== undefined && frameTile !== null && explicitAsset !== undefined;
  const texture = !tileFrame && (file !== undefined || explicitAsset !== undefined)
    ? textureFor(view.assets, file ?? "", explicitAsset)
    : null;

  if (width === undefined && texture !== null) width = texture.texture.w;
  if (height === undefined && texture !== null) height = texture.texture.h;

  const spriteW = width ?? 16;
  const spriteH = height ?? 16;

  const anchorX = sprite.frame?.anchorX ?? Math.floor(spriteW / 2);
  const anchorY = sprite.frame?.anchorY ?? spriteH;

  const boardLeft = Math.round(worldX - anchorX);
  const boardTop = Math.round(worldY - anchorY);

  const dstX = boardLeft - view.camera.x;
  const dstY = boardTop - view.camera.y;
  const dstRect: Rect = { x: dstX, y: dstY, w: spriteW, h: spriteH };

  if (visible(dstRect, view.viewport)) {
    if (texture !== null) {
      const frameKey = sprite.frame?.transparent;
      const inheritedKey = frameKey === undefined ? sprite.transparent : frameKey;
      const key = inheritedKey === undefined ? DEFAULT_SPRITE_KEY : inheritedKey;
      const tint = view.include.shading ? ambientTint(board, view.globalAmbient) : NO_TINT;
      const alpha = sprite.translucency ?? sprite.alpha ?? 255;
      const blend = sprite.blend ?? "normal";
      const src = sprite.frame?.src ?? sprite.src ?? { x: 0, y: 0, w: texture.texture.w, h: texture.texture.h };
      // A frame may place its picture at its own size inside a larger canvas (a single-tile `.gph` frame), exactly
      // as the tile branch places a cell; without `dst` the picture fills the canvas.
      const pictureDst = sprite.frame?.dst === undefined
        ? dstRect
        : { x: dstX + sprite.frame.dst.x, y: dstY + sprite.frame.dst.y, w: sprite.frame.dst.w, h: sprite.frame.dst.h };
      commands.push({
        kind: "blit",
        source: { asset: texture.key, tile: null },
        src,
        dst: pictureDst,
        key,
        tint,
        alpha,
        blend,
        iso2d: false,
      });
    } else {
      const tileIndex = sprite.frame?.tile ?? sprite.tile;
      const tileAsset = sprite.frame?.asset ?? sprite.asset;
      if (tileIndex !== null && tileIndex !== undefined && tileAsset !== undefined) {
        const frameKey = sprite.frame?.transparent;
        const inheritedKey = frameKey === undefined ? sprite.transparent : frameKey;
        const key = inheritedKey === undefined ? TILE_KEY : inheritedKey;
        const tint = view.include.shading ? ambientTint(board, view.globalAmbient) : NO_TINT;
        const alpha = sprite.translucency ?? sprite.alpha ?? 255;
        const blend = sprite.blend ?? "normal";
        const src = sprite.frame?.src ?? sprite.src ?? { x: 0, y: 0, w: spriteW, h: spriteH };
        // A tile frame draws its cell at the cell's own size, placed at the frame canvas origin; the canvas
        // (width/height) only sets the anchor, so a 64x32 frame naming a 32x32 cell paints one cell, not two.
        const cellDst = sprite.frame?.dst === undefined
          ? dstRect
          : { x: dstX + sprite.frame.dst.x, y: dstY + sprite.frame.dst.y, w: sprite.frame.dst.w, h: sprite.frame.dst.h };
        commands.push({
          kind: "blit",
          source: { asset: tileAsset, tile: tileIndex },
          src,
          dst: cellDst,
          key,
          tint,
          alpha,
          blend,
          iso2d: false,
        });
      } else {
        const colour = sprite.key === "player"
          ? { r: 64, g: 96, b: 224 }
          : { r: 192, g: 128, b: 32 };
        commands.push({
          kind: "rect",
          rect: dstRect,
          rgb: colour,
          filled: true,
        });
      }
    }
  }

  if (!redrawUnder) return;
  const underRows: Rect[] | undefined = spritePercent(view) > 0 ? [] : undefined;
  emitUnderVectorRedraw(commands, sprite, board, view, layers, boardLeft, boardTop, spriteW, spriteH, worldX, worldY, imageCache, underRows);
  // E-31: under-vector promotion hides the sprite behind the promoted rows; show it through them translucently.
  if (underRows !== undefined && underRows.length > 0) {
    for (const frame of translucentFrames(sprite, board, view, layers)) {
      for (const row of underRows) {
        const clipped = clipBlit(frame, row);
        if (clipped !== null) commands.push(clipped);
      }
    }
  }
}

/** E-31: the global ghost opacity, 50 unless a script set it. Stored values are unclamped; drawing clamps to 0..100. */
function spritePercent(view: BoardView): number {
  const value = view.spriteTranslucency ?? 50;
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
}

type BlitCommand = Extract<DrawCommand, { readonly kind: "blit" }>;

/** The sprite's picture as translucent blits at the `spriteTranslucency` percentage (a `normal` blit would ignore alpha). */
function translucentFrames(sprite: SpriteDraw, board: WorldBoard, view: BoardView, layers: readonly WorldLayer[]): BlitCommand[] {
  const percent = spritePercent(view);
  const drawn: DrawCommand[] = [];
  emitSprite(drawn, { ...sprite, blend: "translucent", translucency: Math.floor(percent * 255 / 100 + 0.5) }, board, view, layers, undefined, false);
  return drawn.filter((command): command is BlitCommand => command.kind === "blit");
}

/** Intersect a blit with a clip rectangle, keeping the source slice aligned with the visible part of the destination. */
function clipBlit(command: BlitCommand, clip: Rect): BlitCommand | null {
  const left = Math.max(command.dst.x, clip.x);
  const top = Math.max(command.dst.y, clip.y);
  const right = Math.min(command.dst.x + command.dst.w, clip.x + clip.w);
  const bottom = Math.min(command.dst.y + command.dst.h, clip.y + clip.h);
  if (right <= left || bottom <= top) return null;
  if (command.dst.w !== command.src.w || command.dst.h !== command.src.h) return null;
  return {
    ...command,
    src: { x: command.src.x + (left - command.dst.x), y: command.src.y + (top - command.dst.y), w: right - left, h: bottom - top },
    dst: { x: left, y: top, w: right - left, h: bottom - top },
  };
}

type CoverageSpan = readonly [number, number];
type TileCoverage = { readonly rows: readonly CoverageSpan[][]; readonly opaque: boolean };
type TileCoverageCache = Map<AssetKey, Map<string, TileCoverage>>;
type TileBlitCommand = Omit<BlitCommand, "source"> & { readonly source: Extract<BlitCommand["source"], { readonly asset: AssetKey }> & { readonly tile: number } };
type CoveredBlit = { readonly blit: BlitCommand; readonly texture: DecodedTexture | null; readonly sourceOffset: number; coverage?: readonly CoverageSpan[][] };

function sourceOffset(blit: BlitCommand): number {
  const source = blit.source;
  return !("asset" in source) || source.tile === null ? 0 : (source.tile - 1) * (source.asset.endsWith(".iso") ? 64 : TILE_SIZE);
}

function coverageForTile(blit: TileBlitCommand, texture: DecodedTexture, offset: number, cache: TileCoverageCache): TileCoverage {
  const asset = blit.source.asset;
  let byTile = cache.get(asset);
  if (byTile === undefined) { byTile = new Map(); cache.set(asset, byTile); }
  const key = blit.key === null ? "null" : `${blit.key.r},${blit.key.g},${blit.key.b}`;
  const signature = `${blit.source.tile}:${offset}:${blit.src.x}:${blit.src.y}:${blit.src.w}:${blit.src.h}:${blit.dst.w}:${blit.dst.h}:${key}`;
  const cached = byTile.get(signature);
  if (cached !== undefined) return cached;
  const rows: CoverageSpan[][] = [];
  let opaque = true;
  for (let y = 0; y < blit.dst.h; y += 1) {
    const spans: CoverageSpan[] = [];
    let start = -1;
    for (let x = 0; x < blit.dst.w; x += 1) {
      const drawn = blitPixelDrawn(blit, texture, blit.dst.x + x, blit.dst.y + y, offset);
      if (drawn && start < 0) start = x;
      if (!drawn && start >= 0) { spans.push([start, x]); start = -1; }
      if (!drawn) opaque = false;
    }
    if (start >= 0) spans.push([start, blit.dst.w]);
    rows.push(spans);
  }
  const result = { rows, opaque };
  byTile.set(signature, result);
  return result;
}

function addTileCoverage(
  spans: Array<[number, number]>,
  blit: BlitCommand,
  rows: readonly CoverageSpan[][],
  screenY: number,
  clipLeft: number,
  clipRight: number,
): void {
  const row = rows[screenY - blit.dst.y];
  if (row === undefined) return;
  for (const [start, end] of row) {
    const left = Math.max(blit.dst.x + start, clipLeft);
    const right = Math.min(blit.dst.x + end, clipRight);
    if (right > left) spans.push([left, right]);
  }
}
function addRectCoverage(
  spans: Array<[number, number]>,
  blit: BlitCommand,
  screenY: number,
  clipLeft: number,
  clipRight: number,
): void {
  if (screenY < blit.dst.y || screenY >= blit.dst.y + blit.dst.h) return;
  const left = Math.max(blit.dst.x, clipLeft);
  const right = Math.min(blit.dst.x + blit.dst.w, clipRight);
  if (right > left) spans.push([left, right]);
}
type FallbackTileCoverage = ReadonlyMap<SpriteDraw, ReadonlyMap<BlitCommand, ReadonlyMap<number, readonly Rect[]>>>;
type FallbackTileLayer = {
  readonly reach: { readonly x: number; readonly y: number };
  readonly imageIndex: RectIndex<CoveredBlit> | undefined;
  /** Some emitted tile-bitmap cell lacks a decoded texture, so overlapping sprites need the shared fallback. */
  readonly missingImageTile: boolean;
};
type FallbackTileCoverageResult = {
  readonly coverage: FallbackTileCoverage | undefined;
  readonly tileCoverageCache: TileCoverageCache | undefined;
};

/** Resolve missing tile textures conservatively while respecting known tile opacity and colour keys. */
function fallbackTileCoverage(
  board: WorldBoard,
  view: BoardView,
  layers: readonly WorldLayer[],
  sprites: readonly SpriteDraw[],
  frameCache: Map<SpriteDraw, readonly BlitCommand[]>,
  tileCoverageCache: TileCoverageCache | undefined,
  layerData: readonly (FallbackTileLayer | undefined)[],
): FallbackTileCoverageResult | undefined {
  const eligibleSprites = sprites.filter((sprite) => sprite.layer < layers.length);
  if (eligibleSprites.length === 0 || spritePercent(view) <= 0
    || isIsometric(coordLayout(board.coordType))) return undefined;
  type TileCandidate = {
    readonly layer: number;
    readonly blit: TileBlitCommand;
    readonly texture: DecodedTexture | null;
    readonly tileLeft: number;
    readonly tileTop: number;
    readonly tileWidth: number;
    readonly tileHeight: number;
    readonly overlap: Rect;
  };
  const candidatesBySprite = new Map<SpriteDraw, Map<BlitCommand, TileCandidate[]>>();
  let hasMissingTexture = false;
  for (const sprite of eligibleSprites) {
    let frames = frameCache.get(sprite);
    if (frames === undefined) {
      frames = translucentFrames(sprite, board, view, layers);
      frameCache.set(sprite, frames);
    }
    const byFrame = new Map<BlitCommand, TileCandidate[]>();
    candidatesBySprite.set(sprite, byFrame);
    for (const frame of frames) {
      const left = Math.max(0, frame.dst.x);
      const top = Math.max(0, frame.dst.y);
      const right = Math.min(view.viewport.width, frame.dst.x + frame.dst.w);
      const bottom = Math.min(view.viewport.height, frame.dst.y + frame.dst.h);
      if (right <= left || bottom <= top) continue;
      const candidates: TileCandidate[] = [];
      byFrame.set(frame, candidates);
      for (let layerIndex = sprite.layer; layerIndex < layers.length; layerIndex += 1) {
        const layer = layers[layerIndex];
        const data = layerData[layerIndex];
        if (layer === undefined || data === undefined) continue;
        const firstX = Math.max(0, Math.floor((left + view.camera.x - data.reach.x) / TILE_SIZE));
        const lastX = Math.min(board.sizeX - 1, Math.floor((right - 1 + view.camera.x) / TILE_SIZE));
        const firstY = Math.max(0, Math.floor((top + view.camera.y - data.reach.y) / TILE_SIZE));
        const lastY = Math.min(board.sizeY - 1, Math.floor((bottom - 1 + view.camera.y) / TILE_SIZE));
        const layerNumber = layerIndex + 1;
        if (data.missingImageTile && data.imageIndex?.some(left, top, right, bottom, isMissingImageTile)) hasMissingTexture = true;
        for (let y = firstY; y <= lastY; y += 1) {
          for (let x = firstX; x <= lastX; x += 1) {
            const tile = layer.tiles[y * board.sizeX + x];
            if (tile === null || tile === undefined) continue;
            const selected = selectedTile(tile, view.tick);
            if (selected === null) continue;
            const tileWidth = selected.width ?? TILE_SIZE;
            const tileHeight = selected.height ?? TILE_SIZE;
            const tileLeft = x * TILE_SIZE - view.camera.x;
            const tileTop = y * TILE_SIZE - view.camera.y;
            const overlap = {
              x: Math.max(left, tileLeft),
              y: Math.max(top, tileTop),
              w: Math.min(right, tileLeft + tileWidth) - Math.max(left, tileLeft),
              h: Math.min(bottom, tileTop + tileHeight) - Math.max(top, tileTop),
            };
            if (overlap.w <= 0 || overlap.h <= 0) continue;
            const blit = tileCommand(
              board, selected, layerNumber, x, y, tileLeft, tileTop, view.include.shading, view.globalAmbient,
            ) as TileBlitCommand;
            const texture = view.assets?.get(selected.asset) ?? null;
            if (texture === null) hasMissingTexture = true;
            candidates.push({ layer: layerNumber, blit, texture, tileLeft, tileTop, tileWidth, tileHeight, overlap });
          }
        }
      }
    }
  }
  if (!hasMissingTexture) return { coverage: undefined, tileCoverageCache };

  const result = new Map<SpriteDraw, ReadonlyMap<BlitCommand, ReadonlyMap<number, readonly Rect[]>>>();
  for (const sprite of eligibleSprites) {
    const frames = frameCache.get(sprite) ?? [];
    const candidatesByFrame = candidatesBySprite.get(sprite);
    if (frames.length === 0 || candidatesByFrame === undefined) continue;
    const frameCoverage = new Map<BlitCommand, ReadonlyMap<number, readonly Rect[]>>();
    for (const frame of frames) {
      const left = Math.max(0, frame.dst.x);
      const top = Math.max(0, frame.dst.y);
      const right = Math.min(view.viewport.width, frame.dst.x + frame.dst.w);
      const bottom = Math.min(view.viewport.height, frame.dst.y + frame.dst.h);
      if (right <= left || bottom <= top) continue;
      const width = right - left;
      const height = bottom - top;
      let coveringLayers: Uint32Array | undefined;
      for (let layerIndex = sprite.layer; layerIndex < layers.length; layerIndex += 1) {
        const layerNumber = layerIndex + 1;
        for (const candidate of candidatesByFrame.get(frame) ?? []) {
          if (candidate.layer !== layerNumber) continue;
          const pixelLayers = coveringLayers ??= new Uint32Array(width * height);
          const mask = candidate.texture === null ? undefined
            : coverageForTile(candidate.blit, candidate.texture, sourceOffset(candidate.blit), tileCoverageCache ??= new Map());
          const addSpan = (py: number, fromX: number, toX: number): void => {
            const screenY = candidate.tileTop + py;
            if (screenY < candidate.overlap.y || screenY >= candidate.overlap.y + candidate.overlap.h) return;
            const start = Math.max(candidate.overlap.x, candidate.tileLeft + fromX);
            const end = Math.min(candidate.overlap.x + candidate.overlap.w, candidate.tileLeft + toX);
            if (end <= start) return;
            const row = (screenY - top) * width;
            for (let px = start; px < end; px += 1) pixelLayers[row + px - left] = candidate.layer;
          };
          if (mask === undefined || mask.opaque) {
            for (let py = 0; py < candidate.tileHeight; py += 1) addSpan(py, 0, candidate.tileWidth);
          } else {
            for (let py = 0; py < mask.rows.length; py += 1) {
              for (const [start, end] of mask.rows[py] ?? []) addSpan(py, start, end);
            }
          }
        }
        const imageIndex = layerData[layerIndex]?.imageIndex;
        if (imageIndex === undefined) continue;
        for (const cover of imageIndex.query(left, top, right, bottom)) {
          const { blit, texture } = cover;
          const imageLeft = Math.max(left, blit.dst.x);
          const imageTop = Math.max(top, blit.dst.y);
          const imageRight = Math.min(right, blit.dst.x + blit.dst.w);
          const imageBottom = Math.min(bottom, blit.dst.y + blit.dst.h);
          if (imageRight <= imageLeft || imageBottom <= imageTop) continue;
          const pixelLayers = coveringLayers ??= new Uint32Array(width * height);
          for (let screenY = imageTop; screenY < imageBottom; screenY += 1) {
            const spans: Array<[number, number]> = [];
            if (texture === null) addRectCoverage(spans, blit, screenY, left, right);
            else if ("asset" in blit.source && blit.source.tile !== null) {
              const mask = coverageForTile(
                blit as TileBlitCommand, texture, cover.sourceOffset, tileCoverageCache ??= new Map(),
              );
              addTileCoverage(spans, blit, mask.rows, screenY, left, right);
            } else if (cover.coverage === undefined) {
              addImageCoverage(spans, blit, texture, screenY, left, right, cover.sourceOffset);
            } else {
              addScaledImageCoverage(spans, blit, cover.coverage, screenY, left, right);
            }
            const row = (screenY - top) * width;
            for (const [start, end] of spans) {
              for (let px = start; px < end; px += 1) pixelLayers[row + px - left] = layerNumber;
            }
          }
        }
      }
      if (coveringLayers === undefined) continue;
      const byLayer = new Map<number, Rect[]>();
      let active = new Map<string, Rect>();
      const flush = (layer: number, rect: Rect): void => {
        let rects = byLayer.get(layer);
        if (rects === undefined) { rects = []; byLayer.set(layer, rects); }
        rects.push(rect);
      };
      for (let y = 0; y < height; y += 1) {
        const next = new Map<string, Rect>();
        let runStart = 0;
        let runLayer = coveringLayers[y * width] ?? 0;
        for (let x = 1; x <= width; x += 1) {
          const layer = x < width ? coveringLayers[y * width + x] ?? 0 : 0;
          if (layer === runLayer) continue;
          if (runLayer !== 0) {
            const key = `${runLayer}:${runStart}:${x}`;
            const previous = active.get(key);
            next.set(key, previous !== undefined && previous.y + previous.h === top + y
              ? { ...previous, h: previous.h + 1 }
              : { x: left + runStart, y: top + y, w: x - runStart, h: 1 });
          }
          runStart = x;
          runLayer = layer;
        }
        for (const [key, rect] of active) {
          if (!next.has(key)) flush(Number(key.slice(0, key.indexOf(":"))), rect);
        }
        active = next;
      }
      for (const [key, rect] of active) flush(Number(key.slice(0, key.indexOf(":"))), rect);
      frameCoverage.set(frame, byLayer);
    }
    result.set(sprite, frameCoverage);
  }
  return { coverage: result, tileCoverageCache };
}


function imageCoverageRows(blit: BlitCommand, texture: DecodedTexture): readonly CoverageSpan[][] {
  const rows: CoverageSpan[][] = [];
  for (let y = 0; y < blit.src.h; y += 1) {
    const spans: CoverageSpan[] = [];
    let start = -1;
    for (let x = 0; x < blit.src.w; x += 1) {
      const offset = ((blit.src.y + y) * texture.w + blit.src.x + x) * 4;
      const r = texture.rgba[offset];
      const g = texture.rgba[offset + 1];
      const b = texture.rgba[offset + 2];
      const key = blit.key;
      const drawn = (texture.rgba[offset + 3] ?? 0) !== 0
        && (key === null || r !== key.r || g !== key.g || b !== key.b);
      if (drawn && start < 0) start = x;
      if (!drawn && start >= 0) { spans.push([start, x]); start = -1; }
    }
    if (start >= 0) spans.push([start, blit.src.w]);
    rows.push(spans);
  }
  return rows;
}

function addScaledImageCoverage(
  spans: Array<[number, number]>,
  blit: BlitCommand,
  rows: readonly CoverageSpan[][],
  screenY: number,
  clipLeft: number,
  clipRight: number,
): void {
  if (screenY < blit.dst.y || screenY >= blit.dst.y + blit.dst.h || blit.src.w <= 0 || blit.src.h <= 0) return;
  const sourceY = Math.floor((screenY - blit.dst.y) * blit.src.h / blit.dst.h);
  const row = rows[sourceY];
  if (row === undefined) return;
  for (const [start, end] of row) {
    const left = Math.max(blit.dst.x + Math.ceil(start * blit.dst.w / blit.src.w), clipLeft);
    const right = Math.min(blit.dst.x + Math.ceil(end * blit.dst.w / blit.src.w), clipRight);
    if (right > left) spans.push([left, right]);
  }
}

function isMissingImageTile({ blit, texture }: CoveredBlit): boolean {
  return texture === null && "asset" in blit.source && blit.source.tile !== null;
}

function imageCoverageForLayer(
  commands: readonly DrawCommand[],
  start: number,
  end: number,
  view: BoardView,
): RectIndex<CoveredBlit> | undefined {
  let coverage: CoveredBlit[] | undefined;
  for (let index = start; index < end; index += 1) {
    const command = commands[index];
    if (command?.kind !== "blit" || !("asset" in command.source)) continue;
    const texture = view.assets?.get(command.source.asset);
    coverage ??= [];
    coverage.push({ blit: command, texture: texture ?? null, sourceOffset: sourceOffset(command) });
  }
  return coverage === undefined ? undefined
    : createRectIndex(coverage, (cover) => cover.blit.dst, view.viewport.width, view.viewport.height, view.stats);
}

/** E-31: redraw only the upper-layer pixels actually painted over this sprite. */
function emitCoveredSprite(
  commands: DrawCommand[],
  sprite: SpriteDraw,
  board: WorldBoard,
  view: BoardView,
  layers: readonly WorldLayer[],
  coveringLayer: number,
  tileReachX: number,
  tileReachY: number,
  imageIndex: RectIndex<CoveredBlit> | undefined,
  frameCache: Map<SpriteDraw, readonly BlitCommand[]>,
  tileCoverageCache: TileCoverageCache | undefined,
  fallbackCoverage: ReadonlyMap<BlitCommand, ReadonlyMap<number, readonly Rect[]>> | undefined,
): TileCoverageCache | undefined {
  if (spritePercent(view) <= 0 || sprite.layer >= coveringLayer) return tileCoverageCache;
  if (isIsometric(coordLayout(board.coordType))) return tileCoverageCache;
  let frames = frameCache.get(sprite);
  if (frames === undefined) {
    frames = translucentFrames(sprite, board, view, layers);
    frameCache.set(sprite, frames);
  }
  if (frames.length === 0) return tileCoverageCache;

  const tileLayer = fallbackCoverage === undefined ? layers[coveringLayer - 1] : undefined;
  for (const frame of frames) {
    const frameLeft = frame.dst.x;
    const frameTop = frame.dst.y;
    const frameRight = frameLeft + frame.dst.w;
    const frameBottom = frameTop + frame.dst.h;
    const fallbackRects = fallbackCoverage?.get(frame)?.get(coveringLayer);
    let covering: CoveredBlit[] | undefined;
    if (imageIndex !== undefined) {
      for (const candidate of imageIndex.query(frameLeft, frameTop, frameRight, frameBottom)) {
        const { blit } = candidate;
        if (candidate.texture !== null && "asset" in blit.source && blit.source.tile === null && blit.src.w > 0 && blit.src.h > 0
          && blit.src.w * blit.src.h <= frame.dst.w * frame.dst.h * 4) {
          candidate.coverage ??= imageCoverageRows(blit, candidate.texture);
        }
        covering ??= [];
        covering.push(candidate);
      }
    }
    if (tileLayer !== undefined) {
      const firstX = Math.max(0, Math.floor((frameLeft + view.camera.x - tileReachX) / TILE_SIZE));
      const lastX = Math.min(board.sizeX - 1, Math.floor((frameRight - 1 + view.camera.x) / TILE_SIZE));
      const firstY = Math.max(0, Math.floor((frameTop + view.camera.y - tileReachY) / TILE_SIZE));
      const lastY = Math.min(board.sizeY - 1, Math.floor((frameBottom - 1 + view.camera.y) / TILE_SIZE));
      for (let ty = firstY; ty <= lastY; ty += 1) {
        for (let tx = firstX; tx <= lastX; tx += 1) {
          const tile = tileLayer.tiles[ty * board.sizeX + tx];
          if (tile === null || tile === undefined) continue;
          const selected = selectedTile(tile, view.tick);
          if (selected === null) continue;
          const width = selected.width ?? TILE_SIZE;
          const height = selected.height ?? TILE_SIZE;
          const dst = { x: tx * TILE_SIZE - view.camera.x, y: ty * TILE_SIZE - view.camera.y, w: width, h: height };
          if (dst.x >= frameRight || dst.x + dst.w <= frameLeft || dst.y >= frameBottom || dst.y + dst.h <= frameTop
            || !visible(dst, view.viewport)) continue;
          const texture = view.assets?.get(selected.asset) ?? null;
          const blit = tileCommand(board, selected, coveringLayer, tx, ty, dst.x, dst.y, view.include.shading, view.globalAmbient) as BlitCommand;
          covering ??= [];
          covering.push({ blit, texture, sourceOffset: sourceOffset(blit) });
        }
      }
    }
    if (covering === undefined && (fallbackRects === undefined || fallbackRects.length === 0)) continue;

    const fastRects: BlitCommand[] = [];
    let tileFastPath = fallbackRects === undefined || fallbackRects.length === 0;
    for (const cover of covering ?? []) {
      const { blit } = cover;
      if (!("asset" in blit.source) || blit.source.tile === null) { tileFastPath = false; break; }
      if (cover.texture !== null) {
        tileCoverageCache ??= new Map();
        const mask = coverageForTile(blit as TileBlitCommand, cover.texture, cover.sourceOffset, tileCoverageCache);
        if (!mask.opaque) { tileFastPath = false; break; }
      }
      const left = Math.max(frameLeft, blit.dst.x);
      const top = Math.max(frameTop, blit.dst.y);
      const right = Math.min(frameRight, blit.dst.x + blit.dst.w);
      const bottom = Math.min(frameBottom, blit.dst.y + blit.dst.h);
      for (const rect of fastRects) {
        if (left < rect.dst.x + rect.dst.w && right > rect.dst.x
          && top < rect.dst.y + rect.dst.h && bottom > rect.dst.y) { tileFastPath = false; break; }
      }
      if (!tileFastPath) break;
      const clipped = clipBlit(frame, { x: left, y: top, w: right - left, h: bottom - top });
      if (clipped === null) { tileFastPath = false; break; }
      fastRects.push(clipped);
    }
    if (tileFastPath) {
      for (const rect of fastRects) commands.push(rect);
      continue;
    }

    let active = new Map<string, Rect>();
    const flush = (rect: Rect): void => {
      const clipped = clipBlit(frame, rect);
      if (clipped !== null) commands.push(clipped);
    };
    for (let screenY = Math.max(0, frameTop); screenY < Math.min(view.viewport.height, frameBottom); screenY += 1) {
      const coverage: Array<[number, number]> = [];
      for (const cover of covering ?? []) {
        if (cover.texture === null) {
          addRectCoverage(coverage, cover.blit, screenY, frameLeft, frameRight);
        } else if (!("asset" in cover.blit.source) || cover.blit.source.tile === null) {
          if (cover.coverage === undefined) {
            addImageCoverage(coverage, cover.blit, cover.texture, screenY, frameLeft, frameRight, cover.sourceOffset);
          } else {
            addScaledImageCoverage(coverage, cover.blit, cover.coverage, screenY, frameLeft, frameRight);
          }
        } else {
          tileCoverageCache ??= new Map();
          const mask = coverageForTile(cover.blit as TileBlitCommand, cover.texture, cover.sourceOffset, tileCoverageCache);
          addTileCoverage(coverage, cover.blit, mask.rows, screenY, frameLeft, frameRight);
        }
      }
      for (const rect of fallbackRects ?? []) {
        if (screenY >= rect.y && screenY < rect.y + rect.h) {
          const left = Math.max(frameLeft, rect.x);
          const right = Math.min(frameRight, rect.x + rect.w);
          if (right > left) coverage.push([left, right]);
        }
      }
      if (coverage.length === 0) {
        for (const rect of active.values()) flush(rect);
        active.clear();
        continue;
      }
      const next = new Map<string, Rect>();
      for (const [x, end] of mergeIntervals(coverage)) {
        const key = `${x}:${end}`;
        const rect = active.get(key);
        if (rect !== undefined && rect.y + rect.h === screenY) next.set(key, { ...rect, h: rect.h + 1 });
        else next.set(key, { x, y: screenY, w: end - x, h: 1 });
      }
      for (const [key, rect] of active) if (!next.has(key)) flush(rect);
      active = next;
    }
    for (const rect of active.values()) flush(rect);
  }

  return tileCoverageCache;
}

function textureFor(
  assets: ReadonlyMap<AssetKey, DecodedTexture> | undefined,
  file: string,
  explicit: AssetKey | undefined,
): { readonly key: AssetKey; readonly texture: DecodedTexture } | null {
  if (assets === undefined) return null;
  const candidates = explicit === undefined
    ? [assetKey(file), assetKey(`bitmap/${file}`), assetKey(`images/${file}`)]
    : [explicit, assetKey(file), assetKey(`bitmap/${file}`), assetKey(`images/${file}`)];
  for (const key of candidates) {
    const texture = assets.get(key);
    if (texture !== undefined) return { key, texture };
  }
  return null;
}

function selectedTile(tile: WorldTile, tick: number): WorldTile | null {
  const animation = tile.animation;
  if (animation === undefined || animation.frames.length === 0) return tile;
  const index = frameAt(0, tick, animation.ticksPerFrame, animation.frames.length, true);
  return animation.frames[index] ?? null;
}

function tileTint(
  board: WorldBoard,
  layer: number,
  x: number,
  y: number,
  includeShading: boolean,
  globalAmbient: Tint | undefined,
  extra: Tint | undefined,
): Tint {
  const shade = includeShading ? cellTint(board, layer, x, y, globalAmbient) : NO_TINT;
  return extra === undefined ? shade : addTint(shade, extra);
}

function tileCommand(
  board: WorldBoard,
  selected: WorldTile,
  layer: number,
  x: number,
  y: number,
  dx: number,
  dy: number,
  includeShading: boolean,
  globalAmbient: Tint | undefined,
  extraTint?: Tint,
  key: Rgb = TILE_KEY,
): DrawCommand {
  const width = selected.width ?? TILE_SIZE;
  const height = selected.height ?? TILE_SIZE;
  return {
    kind: "blit",
    source: { asset: selected.asset, tile: selected.tile },
    src: { x: 0, y: 0, w: width, h: height },
    dst: { x: dx, y: dy, w: width, h: height },
    key,
    tint: tileTint(board, layer, x, y, includeShading, globalAmbient, addTint(selected.tint ?? NO_TINT, extraTint ?? NO_TINT)),
    alpha: 255,
    blend: "normal",
    iso2d: false,
  };
}

function parallaxOffset(
  camera: number,
  imageSize: number,
  boardSize: number,
  viewportSize: number,
): number {
  const denominator = boardSize - viewportSize;
  if (denominator === 0) return 0;
  return camera * (imageSize - viewportSize) / denominator;
}
function imageCommand(
  image: WorldImage,
  board: WorldBoard,
  texture: DecodedTexture,
  resolvedAsset: AssetKey,
  camera: { readonly x: number; readonly y: number },
  viewport: { readonly width: number; readonly height: number },
  parallax?: BoardView["parallax"],
): BlitCommand | null {
  const imageWidth = image.width ?? texture.w;
  const imageHeight = image.height ?? texture.h;
  let width = imageWidth;
  let height = imageHeight;
  let left = image.left - camera.x;
  let top = image.top - camera.y;
  if (image.drawType === 2) {
    width = board.width;
    height = board.height;
    left = -camera.x;
    top = -camera.y;
  } else if (image.drawType === 1) {
    const parallaxCamera = parallax?.camera ?? camera;
    const parallaxViewport = parallax?.viewport ?? viewport;
    left = image.left - (parallax === undefined ? 0 : camera.x)
      - parallaxOffset(parallaxCamera.x, imageWidth, board.width, parallaxViewport.width);
    top = image.top - (parallax === undefined ? 0 : camera.y)
      - parallaxOffset(parallaxCamera.y, imageHeight, board.height, parallaxViewport.height);
  }
  const dst = { x: left, y: top, w: width, h: height };
  if (!visible(dst, viewport)) return null;
  return {
    kind: "blit",
    source: { asset: resolvedAsset, tile: null },
    src: { x: 0, y: 0, w: texture.w, h: texture.h },
    dst,
    key: image.transparent,
    tint: NO_TINT,
    alpha: 255,
    blend: "normal",
    iso2d: false,
  };
}

function emitImage(
  commands: DrawCommand[],
  image: WorldImage,
  board: WorldBoard,
  view: BoardView,
  layer: number,
): void {
  if (image.layer !== layer) return;
  if (image.cells !== undefined) {
    for (const cell of image.cells) {
      if (cell.tile === null) continue;
      const tile = selectedTile(cell.tile, view.tick);
      if (tile === null) continue;
      const dx = image.left + cell.x * TILE_SIZE - view.camera.x;
      const dy = image.top + cell.y * TILE_SIZE - view.camera.y;
      const width = tile.width ?? TILE_SIZE;
      const height = tile.height ?? TILE_SIZE;
      if (!visible({ x: dx, y: dy, w: width, h: height }, view.viewport)) continue;
      commands.push(tileCommand(board, tile, layer, cell.x, cell.y, dx, dy, view.include.shading, view.globalAmbient, cell.tint));
    }
    return;
  }
  const texture = textureFor(view.assets, image.file, image.asset);
  if (texture === null) return;
  const command = imageCommand(image, board, texture.texture, texture.key, view.camera, view.viewport, view.parallax);
  if (command !== null) commands.push(command);
}

/**
 * One layer of an isometric board (docs/spec/formats/board.md#drawing-order-and-effects,
 * docs/spec/formats/tiles.md#isometric-tiles). Tiles are walked in painter order, which is
 * the projected key `(centre y, centre x)`: row by row for the stacked layout, and
 * diagonal by diagonal (`x + y` constant, `x` rising) for the rotated one, so no sort is
 * needed. An `.iso` tile is blitted 1:1 into its 64×32 diamond; an ordinary tile is
 * blitted with `iso2d` so the rasteriser squashes it into the same diamond.
 */
function emitIsometricLayer(
  commands: DrawCommand[],
  board: WorldBoard,
  layer: WorldLayer,
  layerNumber: number,
  layout: CoordLayout,
  view: BoardView,
): void {
  const gridWidth = board.gridWidth ?? (layout === "iso-rotated" ? board.sizeX + board.sizeY : board.sizeX);
  const gridHeight = board.gridHeight ?? (layout === "iso-rotated" ? gridWidth : board.sizeY);
  const emit = (x: number, y: number): void => {
    const tile = layer.tiles[y * gridWidth + x];
    if (tile === null || tile === undefined) return;
    const selected = selectedTile(tile, view.tick);
    if (selected === null) return;
    const width = selected.width ?? TILE_SIZE;
    const height = selected.height ?? TILE_SIZE;
    const centre = tileToPixel(layout, board.sizeX, x + 1, y + 1);
    const dst: Rect = {
      x: centre.x - ISO_TILE_WIDTH / 2 - view.camera.x,
      y: centre.y - ISO_TILE_HEIGHT / 2 - view.camera.y,
      w: ISO_TILE_WIDTH,
      h: ISO_TILE_HEIGHT,
    };
    if (!visible(dst, view.viewport)) return;
    commands.push({
      kind: "blit",
      source: { asset: selected.asset, tile: selected.tile },
      src: { x: 0, y: 0, w: width, h: height },
      dst,
      key: TILE_KEY,
      tint: tileTint(board, layerNumber, x, y, view.include.shading, view.globalAmbient, selected.tint),
      alpha: 255,
      blend: "normal",
      iso2d: width !== ISO_TILE_WIDTH || height !== ISO_TILE_HEIGHT,
    });
  };
  if (layout === "iso-stacked") {
    for (let y = 0; y < gridHeight; y += 1) {
      for (let x = 0; x < gridWidth; x += 1) emit(x, y);
    }
    return;
  }
  for (let sum = 0; sum <= gridWidth + gridHeight - 2; sum += 1) {
    for (let x = Math.max(0, sum - gridHeight + 1); x <= Math.min(sum, gridWidth - 1); x += 1) emit(x, sum - x);
  }
}

function composeBoardView(view: BoardView): DrawList {
  const { board, viewport, camera } = view;
  let commands: DrawCommand[] = [{ kind: "fill", rgb: board.background }];
  if (view.include.images && board.backgroundImage !== undefined && board.backgroundImage !== "") {
    const texture = textureFor(view.assets, board.backgroundImage, undefined);
    if (texture !== null) {
      const image: WorldImage = {
        file: board.backgroundImage,
        left: 0,
        top: 0,
        layer: 0,
        drawType: board.backgroundDrawType ?? 0,
        transparent: TILE_KEY,
        reserved: 0,
        asset: texture.key,
      };
      const command = imageCommand(image, board, texture.texture, texture.key, camera, viewport, view.parallax);
      if (command !== null) commands.push(command);
    }
  }
  const layers = view.layers ?? board.layers;
  const sortedSprites = (view.include.sprites && view.sprites !== undefined && view.sprites.length > 0)
    ? sortSprites(view.sprites, view.alpha, camera.y)
    : [];
  let coveredFrameCache: Map<SpriteDraw, readonly BlitCommand[]> | undefined;
  let tileCoverageCache: TileCoverageCache | undefined;
  const hasHigherNormalImages = sortedSprites.some((sprite) => (board.images ?? []).some((image) =>
    image.layer > sprite.layer && image.drawType === 0 && image.cells === undefined));
  const needsImageCache = sortedSprites.length > 0 && (board.images?.length ?? 0) > 0
    && ((board.vectors?.length ?? 0) > 0 || hasHigherNormalImages);
  const imageCache: UnderImageCache | undefined = view.include.images && needsImageCache ? {} : undefined;
  const layout = coordLayout(board.coordType);
  // E-31 redraws run only at a non-zero translucency on a 2D board; otherwise no image index is ever queried.
  const coverageEnabled = spritePercent(view) > 0 && !isIsometric(layout);
  if (sortedSprites.length > 0) coveredFrameCache = new Map();
  const layerData: Array<FallbackTileLayer | undefined> = Array.from({ length: layers.length });
  const layerInsertions: Array<{
    readonly index: number;
    readonly layer: WorldLayer;
    readonly layerNumber: number;
    readonly tileReachX: number;
    readonly tileReachY: number;
    readonly imageIndex: RectIndex<CoveredBlit> | undefined;
    commands: DrawCommand[];
  }> = [];
  for (let layerIndex = 0; layerIndex < layers.length; layerIndex += 1) {
    const layer = layers[layerIndex];
    if (layer === undefined) continue;
    const layerNumber = layerIndex + 1;
    let tileReachX = 0;
    let tileReachY = 0;
    if (layout === "2d") {
      for (let y = 0; y < board.sizeY; y += 1) {
        for (let x = 0; x < board.sizeX; x += 1) {
          const tile = layer.tiles[y * board.sizeX + x];
          if (tile === null || tile === undefined) continue;
          const selected = selectedTile(tile, view.tick);
          if (selected === null) continue;
          const width = selected.width ?? TILE_SIZE;
          const height = selected.height ?? TILE_SIZE;
          tileReachX = Math.max(tileReachX, width - TILE_SIZE);
          tileReachY = Math.max(tileReachY, height - TILE_SIZE);
          const dx = x * TILE_SIZE - camera.x;
          const dy = y * TILE_SIZE - camera.y;
          if (!visible({ x: dx, y: dy, w: width, h: height }, viewport)) continue;
          commands.push(tileCommand(board, selected, layerNumber, x, y, dx, dy, view.include.shading, view.globalAmbient));
        }
      }
    } else {
      emitIsometricLayer(commands, board, layer, layerNumber, layout, view);
    }
    const imageCommandStart = commands.length;
    if (view.include.images) {
      for (const image of board.images ?? []) emitImage(commands, image, board, view, layerNumber);
    }
    const layerCommandEnd = commands.length;
    const imageIndex = coverageEnabled && sortedSprites.some((sprite) => sprite.layer < layerNumber)
      ? imageCoverageForLayer(commands, imageCommandStart, layerCommandEnd, view)
      : undefined;
    layerData[layerIndex] = {
      reach: { x: tileReachX, y: tileReachY },
      imageIndex,
      missingImageTile: imageIndex?.items.some(isMissingImageTile) ?? false,
    };
    layerInsertions.push({
      index: commands.length,
      layer,
      layerNumber,
      tileReachX,
      tileReachY,
      imageIndex,
      commands: [],
    });
  }
  const fallbackResult = coveredFrameCache === undefined
    ? undefined
    : fallbackTileCoverage(board, view, layers, sortedSprites, coveredFrameCache, tileCoverageCache, layerData);
  const fallbackCoverage = fallbackResult?.coverage;
  tileCoverageCache = fallbackResult?.tileCoverageCache ?? tileCoverageCache;
  for (const layer of layerInsertions) {
    const additions = layer.commands;
    if (view.include.sprites) {
      for (const sprite of sortedSprites) {
        if (sprite.layer >= layer.layerNumber) continue;
        const spriteFallback = fallbackCoverage?.get(sprite);
        tileCoverageCache = emitCoveredSprite(
          additions, sprite, board, view, layers, layer.layerNumber, layer.tileReachX, layer.tileReachY,
          spriteFallback === undefined ? layer.imageIndex : undefined, coveredFrameCache!, tileCoverageCache, spriteFallback,
        );
      }
    }
    if (view.include.sprites && sortedSprites.length > 0) {
      const layerSprites = layer.layerNumber === 1
        ? sortedSprites.filter((sprite) => sprite.layer <= 1)
        : sortedSprites.filter((sprite) => sprite.layer === layer.layerNumber);
      for (const sprite of layerSprites) {
        emitSprite(additions, sprite, board, view, layers, imageCache);
      }
    }
  }
  const orderedCommands: DrawCommand[] = [];
  let commandIndex = 0;
  for (const layer of layerInsertions) {
    while (commandIndex < layer.index) {
      const command = commands[commandIndex];
      if (command !== undefined) orderedCommands.push(command);
      commandIndex += 1;
    }
    for (const command of layer.commands) orderedCommands.push(command);
  }
  while (commandIndex < commands.length) {
    const command = commands[commandIndex];
    if (command !== undefined) orderedCommands.push(command);
    commandIndex += 1;
  }
  commands = orderedCommands;
  if (view.include.sprites && sortedSprites.length > 0) {
    const higherSprites = sortedSprites.filter((s) => s.layer > layers.length);
    for (const sprite of higherSprites) {
      emitSprite(commands, sprite, board, view, layers, imageCache);
    }
  }
  for (const blit of view.blits ?? []) {
    const dst = { ...blit.dst, x: blit.dst.x - camera.x, y: blit.dst.y - camera.y };
    if (!visible(dst, viewport)) continue;
    commands.push({
      kind: "blit",
      source: { asset: blit.asset, tile: null },
      src: blit.src,
      dst,
      key: blit.key ?? null,
      tint: blit.tint ?? NO_TINT,
      alpha: blit.alpha ?? 255,
      blend: blit.blend ?? "normal",
      iso2d: blit.iso2d ?? false,
    });
  }
  return { protocolVersion: 3, tick: view.tick, width: viewport.width, height: viewport.height, commands, marginCommands: [] };
}

export type BoardComposeView = Omit<BoardView, "board" | "assets"> & {
  readonly assets?: ReadonlyMap<AssetKey, DecodedTexture>;
};

export function composeBoard(view: BoardView): DrawList;
export function composeBoard(
  board: WorldBoard,
  assets: ReadonlyMap<AssetKey, DecodedTexture>,
  view: BoardComposeView,
): DrawList;
export function composeBoard(
  first: BoardView | WorldBoard,
  second?: ReadonlyMap<AssetKey, DecodedTexture>,
  third?: BoardComposeView,
): DrawList {
  if (third !== undefined) {
    const base = { ...third, board: first as WorldBoard };
    return second === undefined ? composeBoardView(base) : composeBoardView({ ...base, assets: second });
  }
  return composeBoardView(first as BoardView);
}
