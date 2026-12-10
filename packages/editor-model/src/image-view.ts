/**
 * The read-only image viewer's model (T-83; docs/spec/formats/images.md#viewing-an-image).
 *
 * The viewer draws the engine's own decode — `decodeTexture` for a PNG, JPEG or Windows bitmap and `decodeGif` for
 * every page of a GIF — so what an author sees is exactly the pixels a game loads
 * (docs/spec/formats/images.md#the-shared-decode-contract). This module is pure and DOM-free: it turns file bytes into
 * frames and turns the viewer's view settings (zoom, colour key, elapsed time) into what to draw. The view in
 * `editor-ui` draws the result into a canvas; nothing here reads or writes a file.
 *
 * A colour key is never part of an image file (docs/spec/formats/images.md#the-shared-decode-contract), so a chosen key
 * exists only as the transparent copy this module returns. An animated GIF plays with the engine's own timing: one
 * frame delay taken from the first page and advanced on the 60 Hz tick, exactly as
 * `docs/spec/formats/animation.md#animated-gif` rules (R-10).
 */

import { decodeGif, decodeTexture, frameAt, secondsToTicks } from "@tk-reawakened/core";
import type { FormatError } from "@tk-reawakened/core";

/** The engine's fixed time tick (60 Hz), the shortest a frame can be shown (ADR 0002, G3). */
export const IMAGE_FRAME_TICK_MS = 1000 / 60;

/** The zoom steps, in whole pixels per image pixel so a picture stays crisp. 1 is 1:1. */
export const IMAGE_ZOOM_LEVELS: readonly number[] = [1, 2, 3, 4, 6, 8, 12, 16];

/** Extensions the viewer shows. The kind is decided by the bytes; this only picks which navigator rows open here. */
const VIEWABLE_EXTENSIONS = new Set([".bmp", ".png", ".gif", ".jpg", ".jpeg"]);

/** Whether `path` names a file the image viewer opens (T-83). */
export function isViewableImagePath(path: string): boolean {
  const dot = path.lastIndexOf(".");
  return dot >= 0 && VIEWABLE_EXTENSIONS.has(path.slice(dot).toLowerCase());
}

/** The file's own name, for the viewer's heading and a refusal that says which file it was. */
export function imageViewName(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut < 0 ? path : path.slice(cut + 1);
}

/** One page of an image: the decoded straight RGBA and this page's own frame time. */
export interface ImageViewFrame {
  /** `width × height × 4` straight RGBA bytes, the file's own colours and alpha, top row first. */
  readonly rgba: Uint8Array;
  /** This page's frame time from its control extension, in seconds; 0 when it has none. */
  readonly delaySeconds: number;
}

/** What the viewer can show of one file: its pages, its size, or the reason it cannot be shown at all. */
export interface ImageView {
  /** A single still picture, a multi-page animation, or a file the engine's decode refused. */
  readonly kind: "still" | "animated" | "unreadable";
  /** The picture's width in pixels; 0 when unreadable. */
  readonly width: number;
  /** The picture's height in pixels; 0 when unreadable. */
  readonly height: number;
  /** The pages in file order. A still picture is one frame. Empty when unreadable. */
  readonly frames: readonly ImageViewFrame[];
  /** A GIF's own key-out colour (R-10), shown as information; `null` for the other kinds. */
  readonly transparent: { readonly r: number; readonly g: number; readonly b: number } | null;
  /** Why the file cannot be shown, in a sentence naming what is wrong and where; `null` when it can. */
  readonly reason: string | null;
}

/** The prefix every GIF begins with, so the animation path is chosen without decoding twice. */
function isGif(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
}

/** The viewer's refusal, carrying the decode's own located error so the reason is precise, never a guess. */
function unreadable(error: FormatError): ImageView {
  return {
    kind: "unreadable",
    width: 0,
    height: 0,
    frames: [],
    transparent: null,
    reason: `${error.message} (at byte ${error.offset}; ${error.section})`,
  };
}

/**
 * Decode `bytes` for the viewer (docs/spec/formats/images.md#the-shared-decode-contract).
 *
 * A GIF takes the animation path (`decodeGif`), so every page is available in file order; every other kind is the one
 * still picture `decodeTexture` returns. A file whose signature none of the readers accepts, or which a reader
 * refuses, is `unreadable` with the reader's located reason — never an exception and never a plausible wrong picture.
 */
export function decodeImageView(bytes: Uint8Array, ref?: string): ImageView {
  if (isGif(bytes)) {
    const gif = decodeGif(bytes, ref);
    if (!gif.ok) return unreadable(gif.error);
    const frames = gif.value.frames.map((frame): ImageViewFrame => ({ rgba: frame.rgba, delaySeconds: frame.delay }));
    return {
      kind: frames.length > 1 ? "animated" : "still",
      width: gif.value.w,
      height: gif.value.h,
      frames,
      transparent: gif.value.transparent,
      reason: null,
    };
  }
  const texture = decodeTexture(bytes, ref);
  if (!texture.ok) return unreadable(texture.error);
  return {
    kind: "still",
    width: texture.value.w,
    height: texture.value.h,
    frames: [{ rgba: texture.value.rgba, delaySeconds: 0 }],
    transparent: null,
    reason: null,
  };
}

/** A colour key as three channels. */
export interface ColourKey {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * Read a colour key the author typed: six hexadecimal digits, with or without a leading `#` (or `0x`). Anything else is
 * `null`, so the viewer can say what shape it expects instead of applying a guess.
 */
export function parseColourKey(text: string): ColourKey | null {
  const trimmed = text.trim().replace(/^0x/i, "").replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(trimmed)) return null;
  return {
    r: Number.parseInt(trimmed.slice(0, 2), 16),
    g: Number.parseInt(trimmed.slice(2, 4), 16),
    b: Number.parseInt(trimmed.slice(4, 6), 16),
  };
}

/** The key as the viewer's field shows it: `#rrggbb`. */
export function colourKeyText(key: ColourKey): string {
  const hex = (value: number): string => value.toString(16).padStart(2, "0");
  return `#${hex(key.r)}${hex(key.g)}${hex(key.b)}`;
}

/**
 * A fresh copy of `rgba` with every pixel whose red, green and blue equal `key` made fully transparent. This is the
 * view's own preview: the file is untouched, and the engine's decode is never given a key
 * (docs/spec/formats/images.md#the-shared-decode-contract).
 */
export function colourKeyRgba(rgba: Uint8Array, key: ColourKey): Uint8Array {
  const out = rgba.slice();
  for (let at = 0; at + 3 < out.length; at += 4) {
    if (out[at] === key.r && out[at + 1] === key.g && out[at + 2] === key.b) out[at + 3] = 0;
  }
  return out;
}

/** The zoom step after `zoom` in `direction`, clamped to the whole-pixel steps. */
export function nextZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return IMAGE_ZOOM_LEVELS.find((level) => level > zoom) ?? IMAGE_ZOOM_LEVELS[IMAGE_ZOOM_LEVELS.length - 1]!;
  return [...IMAGE_ZOOM_LEVELS].reverse().find((level) => level < zoom) ?? IMAGE_ZOOM_LEVELS[0]!;
}

/**
 * The largest whole-pixel zoom at which the whole picture fits in `viewportWidth × viewportHeight`, at least 1:1 and at
 * most the largest step. A viewport that has not been measured gives 1:1, never 0.
 */
export function fitZoom(width: number, height: number, viewportWidth: number, viewportHeight: number): number {
  if (width <= 0 || height <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return 1;
  const scale = Math.min(viewportWidth / width, viewportHeight / height, IMAGE_ZOOM_LEVELS[IMAGE_ZOOM_LEVELS.length - 1]!);
  return Math.max(1, Math.floor(scale));
}

/**
 * The engine's frame delay for an animation, in ticks: **one delay from the first page**, the R-10 reading
 * (docs/spec/formats/animation.md#animated-gif). A stored 0 still shows a frame on one tick, as the engine's
 * `frameAt` does, so playback cannot spin.
 */
export function frameDelayTicks(frames: readonly ImageViewFrame[]): number {
  const first = frames[0];
  if (first === undefined) return 1;
  return Math.max(1, secondsToTicks(first.delaySeconds) ?? 1);
}

/**
 * The frame showing at `tick` of a looping animation, from the engine's one delay and its fixed 60 Hz tick
 * (docs/spec/formats/animation.md#animated-gif). `count` pages repeat after `delayTicks × count` ticks.
 */
export function frameIndexAtTick(tick: number, delayTicks: number, count: number): number {
  if (count <= 0) return 0;
  return frameAt(0, Math.max(0, tick), delayTicks, count, true);
}

/** The frame `delta` steps from `index`, wrapping at either end. */
export function stepFrame(index: number, count: number, delta: number): number {
  if (count <= 0) return 0;
  return ((index + delta) % count + count) % count;
}

/** A down-sampled copy for the asset picker's thumbnail, by nearest pixel so it stays faithful to the decode. */
export interface ThumbnailPixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/**
 * `rgba` as at most `maxWidth × maxHeight` pixels, preserving the aspect ratio and never enlarging. The sample is the
 * nearest source pixel, so the thumbnail shows the file's own colours rather than an averaged blend.
 */
export function thumbnailPixels(rgba: Uint8Array, width: number, height: number, maxWidth = 96, maxHeight = 96): ThumbnailPixels {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return { width: 0, height: 0, rgba: new Uint8Array() };
  if (width <= maxWidth && height <= maxHeight) return { width, height, rgba: rgba.slice() };
  const scale = Math.min(maxWidth / width, maxHeight / height);
  const toWidth = Math.max(1, Math.min(maxWidth, Math.floor(width * scale)));
  const toHeight = Math.max(1, Math.min(maxHeight, Math.floor(height * scale)));
  const out = new Uint8Array(toWidth * toHeight * 4);
  for (let y = 0; y < toHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.floor((y * height) / toHeight));
    for (let x = 0; x < toWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.floor((x * width) / toWidth));
      const from = (sourceY * width + sourceX) * 4;
      const to = (y * toWidth + x) * 4;
      out[to] = rgba[from]!;
      out[to + 1] = rgba[from + 1]!;
      out[to + 2] = rgba[from + 2]!;
      out[to + 3] = rgba[from + 3]!;
    }
  }
  return { width: toWidth, height: toHeight, rgba: out };
}

/** A file size in words for the viewer: exact bytes, then one decimal for kilobytes and megabytes. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} byte${bytes === 1 ? "" : "s"}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
