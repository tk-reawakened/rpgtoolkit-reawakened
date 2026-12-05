import { defineCommands } from "@tk-reawakened/editor-model";
import { useEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

type Mode = "repeat" | "neighbors";
interface PreviewActions { readonly choose: (mode: Mode) => void }
const COMMANDS = defineCommands<PreviewActions>([
  { id: "artworkSeams.repeat", label: "Repeat", description: "Check the selected artwork repeated in a three-by-three view without editing it.", category: "View", run: context => context.choose("repeat") },
  { id: "artworkSeams.neighbors", label: "Source neighbors", description: "Check surrounding source-sheet pixels without editing artwork or board placements.", category: "View", run: context => context.choose("neighbors") },
]);

interface Props {
  readonly source: () => HTMLCanvasElement | { readonly width: number; readonly height: number; readonly data: ArrayLike<number> } | null;
  /** Accepted pixel identity; changes when an existing source canvas is repainted. */
  readonly version: object | null;
  readonly rect: readonly [number, number, number, number] | null;
  readonly label: string;
}

/** Presentation only: never reads pixels back or allocates a source-sized duplicate. */
export function ArtworkRepeatPreview({ source, version, rect, label }: Props) {
  const [mode, choose] = useState<Mode>("repeat");
  const target = useRef<HTMLCanvasElement>(null);
  const [available, setAvailable] = useState(false);
  const raster = useRef<ImageData | null>(null);
  const painted = useRef<{ canvas: HTMLCanvasElement; pixels: object; version: object | null; x: number; y: number; width: number; height: number; mode: Mode } | null>(null);
  const lost = useRef<HTMLCanvasElement | null>(null);
  const [, refresh] = useState(0);
  const commands = useEditorCommands(COMMANDS, { choose });
  const valid = rect !== null && rect.every(Number.isFinite) && rect[2] > 0 && rect[3] > 0;
  useEffect(() => {
    const canvas = target.current;
    if (canvas === null) return;
    const onLost = () => {
      lost.current = canvas;
      painted.current = null;
      setAvailable(false);
    };
    const onRestored = () => {
      lost.current = null;
      painted.current = null;
      refresh(value => value + 1);
    };
    canvas.addEventListener("contextlost", onLost);
    canvas.addEventListener("contextrestored", onRestored);
    return () => {
      canvas.removeEventListener("contextlost", onLost);
      canvas.removeEventListener("contextrestored", onRestored);
      if (lost.current === canvas) lost.current = null;
    };
  }, [valid]);
  const scale = valid ? Math.min(3, 96 / rect[2], 96 / rect[3]) : 1;
  const cellWidth = valid ? Math.max(1, Math.floor(rect[2] * scale)) : 1;
  const cellHeight = valid ? Math.max(1, Math.floor(rect[3] * scale)) : 1;
  // Runs after the containing view has painted its accepted source in layout effects.
  // A stable source canvas can acquire new pixels without changing its object identity.
  useEffect(() => {
    const canvas = target.current;
    const image = source();
    const context = canvas?.getContext("2d");
    const ready = valid && rect !== null && image !== null && context != null && canvas !== null && lost.current !== canvas;
    setAvailable(ready);
    if (!ready || canvas === null || context == null || rect === null || image === null) {
      if (canvas !== null && lost.current !== canvas) context?.clearRect(0, 0, canvas.width, canvas.height);
      painted.current = null;
      return;
    }
    const [x, y, width, height] = rect;
    const identity = "data" in image ? image.data : image;
    const previous = painted.current;
    if (previous !== null && previous.canvas === canvas && previous.pixels === identity && previous.version === version
      && previous.x === x && previous.y === y && previous.width === width && previous.height === height && previous.mode === mode) return;
    painted.current = { canvas, pixels: identity, version, x, y, width, height, mode };
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = false;
    if ("data" in image) {
      let pixels = raster.current;
      if (pixels === null || pixels.width !== canvas.width || pixels.height !== canvas.height) {
        pixels = context.createImageData(canvas.width, canvas.height);
        raster.current = pixels;
      } else pixels.data.fill(0);
      for (let dy = 0; dy < canvas.height; dy += 1) {
        const row = Math.floor(dy / cellHeight);
        const sy = y + (mode === "neighbors" ? (row - 1) * height : 0) + Math.floor(((dy % cellHeight) + 0.5) * height / cellHeight);
        if (sy < 0 || sy >= image.height) continue;
        for (let dx = 0; dx < canvas.width; dx += 1) {
          const column = Math.floor(dx / cellWidth);
          const sx = x + (mode === "neighbors" ? (column - 1) * width : 0) + Math.floor(((dx % cellWidth) + 0.5) * width / cellWidth);
          if (sx < 0 || sx >= image.width) continue;
          const from = (sy * image.width + sx) * 4;
          const to = (dy * canvas.width + dx) * 4;
          for (let channel = 0; channel < 4; channel += 1) pixels.data[to + channel] = image.data[from + channel] ?? 0;
        }
      }
      context.putImageData(pixels, 0, 0);
      return;
    }
    for (let row = 0; row < 3; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        const sx = mode === "repeat" ? x : x + (column - 1) * width;
        const sy = mode === "repeat" ? y : y + (row - 1) * height;
        // Explicit clipping leaves out-of-sheet context transparent, without stretching it.
        const left = Math.max(0, sx), top = Math.max(0, sy);
        const right = Math.min(image.width, sx + width), bottom = Math.min(image.height, sy + height);
        if (right <= left || bottom <= top) continue;
        context.drawImage(image, left, top, right - left, bottom - top,
          column * cellWidth + (left - sx) * cellWidth / width,
          row * cellHeight + (top - sy) * cellHeight / height,
          (right - left) * cellWidth / width, (bottom - top) * cellHeight / height);
      }
    }
  });
  return <CommandScope as="section" commands={commands} class="tkr-artwork-seam-preview" aria-label="Repeat and neighbor preview">
    <div class="tkr-artwork-seam-controls" role="group" aria-label="Seam preview mode">
      <CommandButton command="artworkSeams.repeat" aria-pressed={mode === "repeat"} />
      <CommandButton command="artworkSeams.neighbors" aria-pressed={mode === "neighbors"} />
    </div>
    <p>{label}. Read-only source context; no board placements are shown.</p>
    {valid && <div class="tkr-artwork-seam-picture" hidden={!available} style={{ width: `${cellWidth * 3 * Math.max(1, 64 / Math.max(cellWidth, cellHeight))}px` }}>
      <canvas ref={target} width={cellWidth * 3} height={cellHeight * 3} role="img" aria-label={mode === "repeat" ? "Artwork repeated three by three" : "Artwork with source neighbors"} />
      <svg viewBox="0 0 3 3" preserveAspectRatio="none" aria-hidden="true"><rect x="1" y="1" width="1" height="1" /></svg>
    </div>}
    {(!valid || !available) && <p>Seam preview unavailable: select artwork with available pixels.</p>}
  </CommandScope>;
}
