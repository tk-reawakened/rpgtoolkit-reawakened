import { decodeGif, decodeTexture, type DecodedGif, type DecodedTexture } from "@tk-reawakened/core";
import { IMAGE_ASSET_COMMANDS, IMAGE_ASSET_ZOOMS, type ImageAssetCommandContext, type ImageAssetZoom } from "@tk-reawakened/editor-model";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

/** The largest canvas side this viewer draws; a bigger picture or step is refused instead of exhausting the page. */
const MAX_CANVAS_SIDE = 8192;
/** The slowest the animation clock may run a zero-delay page, matching the editor's 60 Hz floor. */
const MIN_FRAME_MS = 1000 / 60;

export interface ImageAssetViewProps {
  /** The project-relative path, shown as the view's name and in errors. */
  readonly path: string;
  /** The file's own bytes; the viewer only reads them. */
  readonly bytes: Uint8Array;
}

type Format = "BMP" | "GIF" | "JPEG" | "PNG" | "unknown";

interface DecodedPicture {
  readonly w: number;
  readonly h: number;
  readonly format: Format;
  /** One straight-RGBA page per frame; a still picture has one. */
  readonly frames: readonly Uint8Array[];
  /** The first page's delay in seconds, which R-10 applies to every page (docs/spec/formats/animation.md). */
  readonly delay: number;
  readonly animated: boolean;
}

type DecodeResult = { readonly ok: true; readonly picture: DecodedPicture } | { readonly ok: false; readonly reason: string };

const GIF_SIGNATURE = [0x47, 0x49, 0x46, 0x38] as const;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;
const BMP_SIGNATURE = [0x42, 0x4d] as const;

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);
}

/** The format is chosen by signature, exactly as the shared decoder does (docs/spec/formats/images.md#the-shared-decode-contract). */
function formatOf(bytes: Uint8Array): Format {
  if (startsWith(bytes, PNG_SIGNATURE)) return "PNG";
  if (startsWith(bytes, JPEG_SIGNATURE)) return "JPEG";
  if (startsWith(bytes, BMP_SIGNATURE)) return "BMP";
  if (startsWith(bytes, GIF_SIGNATURE)) return "GIF";
  return "unknown";
}

function gifPicture(gif: DecodedGif): DecodedPicture {
  return {
    w: gif.w,
    h: gif.h,
    format: "GIF",
    frames: gif.frames.map((frame) => frame.rgba),
    delay: gif.frames[0]?.delay ?? 0,
    animated: gif.frames.length > 1,
  };
}

function texturePicture(texture: DecodedTexture, format: Format): DecodedPicture {
  return { w: texture.w, h: texture.h, format, frames: [texture.rgba], delay: 0, animated: false };
}

/**
 * Decode through the engine's one image reader (AD-28). A GIF keeps every page and the first page's delay; everything
 * else is one page. A refusal is the reader's located message, never a guessed picture.
 */
function decodePicture(path: string, bytes: Uint8Array): DecodeResult {
  const format = formatOf(bytes);
  if (format === "GIF") {
    const gif = decodeGif(bytes, path);
    return gif.ok ? { ok: true, picture: gifPicture(gif.value) } : { ok: false, reason: gif.error.message };
  }
  const texture = decodeTexture(bytes, path);
  return texture.ok ? { ok: true, picture: texturePicture(texture.value, format) } : { ok: false, reason: texture.error.message };
}

/** The largest whole-pixel zoom whose canvas stays under the viewer's bound. */
function maxZoomFor(w: number, h: number): ImageAssetZoom {
  let chosen: ImageAssetZoom = 1;
  for (const zoom of IMAGE_ASSET_ZOOMS) {
    if (w * zoom <= MAX_CANVAS_SIDE && h * zoom <= MAX_CANVAS_SIDE) chosen = zoom;
  }
  return chosen;
}

/** The next or previous step in the fixed ladder. */
function stepZoom(zoom: ImageAssetZoom, up: boolean): ImageAssetZoom {
  const index = IMAGE_ASSET_ZOOMS.indexOf(zoom);
  return IMAGE_ASSET_ZOOMS[Math.max(0, Math.min(IMAGE_ASSET_ZOOMS.length - 1, index + (up ? 1 : -1)))] ?? zoom;
}

/** `#rrggbb` for a colour input, from the bytes of a decoded pixel. */
function hexOf(rgba: Uint8Array, pixel: number): string {
  const at = pixel * 4;
  const hex = (value: number): string => value.toString(16).padStart(2, "0");
  return `#${hex(rgba[at] ?? 0)}${hex(rgba[at + 1] ?? 0)}${hex(rgba[at + 2] ?? 0)}`;
}

/**
 * A copy of the page with every pixel whose red, green and blue equal the chosen key made transparent. The engine tests
 * the key on RGB and ignores alpha (core/raster/raster.ts); it never changes the decoded bytes or the file.
 */
function applyKey(rgba: Uint8Array, key: { readonly r: number; readonly g: number; readonly b: number }): Uint8Array {
  const out = rgba.slice();
  for (let at = 0; at < out.length; at += 4) {
    if (out[at] === key.r && out[at + 1] === key.g && out[at + 2] === key.b) out[at + 3] = 0;
  }
  return out;
}

/**
 * A read-only picture (T-83): the file's own pixels at a crisp whole-pixel zoom over a transparency checkerboard, with
 * its dimensions and format, an optional colour-key preview, and an animated GIF played at the first page's delay. It
 * holds no document, writes nothing and remembers nothing: every view setting dies with the tab.
 */
export function ImageAssetView({ path, bytes }: ImageAssetViewProps) {
  const decoded = useMemo(() => decodePicture(path, bytes), [path, bytes]);
  return decoded.ok
    ? <ImagePicture path={path} bytes={bytes} picture={decoded.picture} />
    : <ImageFailure path={path} bytes={bytes} reason={decoded.reason} />;
}

function ImageFailure({ path, bytes, reason }: { readonly path: string; readonly bytes: Uint8Array; readonly reason: string }) {
  return (
    <section class="tkr-image-asset tkr-image-asset-failed" aria-label={`${path} image viewer`}>
      <h2 class="tkr-image-asset-title">{path}</h2>
      <p class="tkr-image-asset-status" role="alert">
        {path} cannot be shown. The file is {bytes.length} bytes. {reason}
      </p>
    </section>
  );
}

function ImagePicture({ path, bytes, picture }: { readonly path: string; readonly bytes: Uint8Array; readonly picture: DecodedPicture }) {
  if (picture.w > MAX_CANVAS_SIDE || picture.h > MAX_CANVAS_SIDE) {
    return <ImageFailure path={path} bytes={bytes} reason={`The picture is ${picture.w} × ${picture.h}, larger than this viewer's ${MAX_CANVAS_SIDE}-pixel canvas.`} />;
  }
  return <ImageCanvas path={path} bytes={bytes} picture={picture} />;
}

function ImageCanvas({ path, bytes, picture }: { readonly path: string; readonly bytes: Uint8Array; readonly picture: DecodedPicture }) {
  const maxZoom = maxZoomFor(picture.w, picture.h);
  const [zoom, setZoom] = useState<ImageAssetZoom>(1);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(() => !(typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches));
  const [keyEnabled, setKeyEnabled] = useState(false);
  const [keyHex, setKeyHex] = useState(() => hexOf(picture.frames[0] ?? new Uint8Array(4), 0));
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(keyHex);
  const key = match === null ? null : { r: parseInt(match[1]!, 16), g: parseInt(match[2]!, 16), b: parseInt(match[3]!, 16) };
  const frameCount = picture.frames.length;
  const current = picture.frames[Math.min(frame, frameCount - 1)] ?? null;
  const keyed = useMemo(
    () => (keyEnabled && key !== null && current !== null ? applyKey(current, key) : current),
    [current, key, keyEnabled],
  );
  const canvas = useRef<HTMLCanvasElement>(null);
  const [canvasFailure, setCanvasFailure] = useState<string | null>(null);
  const delayMs = Math.max(MIN_FRAME_MS, Math.round(picture.delay * 1000));

  // The clock is a view detail: one timer per page, cleaned up when the tab closes, pauses or changes picture.
  useLayoutEffect(() => {
    if (!picture.animated || !playing || frameCount < 2) return undefined;
    const timer = globalThis.setTimeout(() => setFrame((value) => (value + 1) % frameCount), delayMs);
    return () => globalThis.clearTimeout(timer);
  }, [picture.animated, playing, frameCount, delayMs, frame]);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (element === null || keyed === null) return;
    const context = element.getContext("2d");
    if (context === null) {
      setCanvasFailure("This host could not create a canvas, so the picture cannot be drawn.");
      return;
    }
    setCanvasFailure(null);
    const scratch = element.ownerDocument.createElement("canvas");
    scratch.width = picture.w;
    scratch.height = picture.h;
    const scratchContext = scratch.getContext("2d");
    if (scratchContext === null) {
      setCanvasFailure("This host could not create a canvas, so the picture cannot be drawn.");
      return;
    }
    // The decoded pixels are straight RGBA; the ImageData constructor copies them into the page, never the reverse.
    scratchContext.putImageData(
      new ImageData(new Uint8ClampedArray(keyed.buffer as ArrayBuffer, keyed.byteOffset, keyed.byteLength), picture.w, picture.h),
      0, 0,
    );
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, element.width, element.height);
    context.drawImage(scratch, 0, 0, element.width, element.height);
  }, [picture.w, picture.h, keyed, zoom]);

  const commands = useEditorCommands<ImageAssetCommandContext>(IMAGE_ASSET_COMMANDS, {
    zoom,
    maxZoom,
    animated: picture.animated,
    playing,
    colourKey: keyEnabled,
    zoomIn: () => setZoom((value) => {
      const next = stepZoom(value, true);
      return next <= maxZoom ? next : maxZoom;
    }),
    zoomOut: () => setZoom((value) => {
      const next = stepZoom(value, false);
      return next >= 1 ? next : 1;
    }),
    resetZoom: () => setZoom(1),
    toggleAnimation: () => setPlaying((value) => !value),
    toggleColourKey: () => setKeyEnabled((value) => !value),
  });

  return (
    <CommandScope commands={commands} as="section" class="tkr-image-asset" aria-label={`${path} image viewer`}>
      <header class="tkr-image-asset-toolbar">
        <h2 class="tkr-image-asset-title">{path}</h2>
        <p class="tkr-image-asset-info" data-image-info>
          {picture.w} × {picture.h} px · {picture.format} · {bytes.length} bytes · {zoom}×
          {picture.animated ? ` · page ${Math.min(frame, frameCount - 1) + 1} of ${frameCount}` : ""}
        </p>
        <div class="tkr-image-asset-controls" role="group" aria-label="Picture view">
          <CommandButton command="image.zoomOut" />
          <CommandButton command="image.zoomIn" />
          <CommandButton command="image.zoomReset" />
          {picture.animated ? (
            <CommandButton command="image.toggleAnimation">{playing ? "Pause animation" : "Play animation"}</CommandButton>
          ) : null}
          <label class="tkr-image-asset-key">
            <span>Colour key</span>
            <input type="color" value={keyHex} aria-label="Colour key" onInput={(event) => setKeyHex(event.currentTarget.value)} />
          </label>
          <CommandButton command="image.toggleColourKey">{keyEnabled ? "Hide colour key" : "Show colour key"}</CommandButton>
        </div>
      </header>
      <div class="tkr-image-asset-stage" role="img" aria-label={`${path}, ${picture.w} by ${picture.h} pixels`}>
        <canvas ref={canvas} class="tkr-image-asset-canvas" width={picture.w * zoom} height={picture.h * zoom} />
      </div>
      {canvasFailure === null ? null : <p class="tkr-image-asset-status" role="alert">{canvasFailure}</p>}
      <p class="tkr-image-asset-note" role="note">
        Read-only. This preview does not change the file. The colour key is a view setting and is not saved.
      </p>
    </CommandScope>
  );
}
