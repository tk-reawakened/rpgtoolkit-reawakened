import { artworkEffectChanges, cropTilesetImport, defineCommands, type ArtworkEffectRaster, type TilesetPixelChange } from "@tk-reawakened/editor-model";
import type { DecodedTexture } from "@tk-reawakened/core";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

interface TilesetArtImportPanelProps {
  readonly fileName: string;
  readonly image: DecodedTexture;
  readonly tile: ArtworkEffectRaster;
  readonly slot: number;
  readonly id: string;
  readonly stale: boolean;
  readonly busy: boolean;
  readonly applying: boolean;
  readonly onApply: (changes: readonly TilesetPixelChange[]) => void;
  readonly onCancel: () => void;
}

export const TILESET_IMPORT_COMMANDS = defineCommands<{
  readonly canApply: boolean;
  readonly applying: boolean;
  readonly apply: () => void;
  readonly cancel: () => void;
}>([
  { id: "tilesetImport.apply", label: "Replace Tile with Image", description: "Replace the selected tile with the reviewed crop as one undoable edit.", category: "Edit",
    enabled: (context) => context.canApply || "Review a valid, changed crop of the selected tile", run: (context) => context.apply() },
  { id: "tilesetImport.cancel", label: "Cancel Tile Image Import", description: "Close the import preview without changing the tileset or image.", category: "Edit",
    enabled: (context) => !context.applying || "Wait for the tile edit to finish", run: (context) => context.cancel() },
]);

export function TilesetArtImportPanel({ fileName, image, tile, slot, id, stale, busy, applying, onApply, onCancel }: TilesetArtImportPanelProps) {
  const [x, setX] = useState("0");
  const [y, setY] = useState("0");
  const [previewAvailable, setPreviewAvailable] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const size = tile.width;
  const crop = useMemo(() => cropTilesetImport(image, size, x === "" ? NaN : Number(x), y === "" ? NaN : Number(y)), [image, size, x, y]);
  const changes = useMemo(() => crop.ok ? artworkEffectChanges(tile, crop.value) : [], [crop, tile]);
  const canApply = !stale && !busy && previewAvailable && changes.length > 0;
  const commands = useEditorCommands(TILESET_IMPORT_COMMANDS, {
    canApply, applying, apply: () => { if (canApply) onApply(changes); }, cancel: onCancel,
  });
  useLayoutEffect(() => firstField.current?.focus(), []);
  useLayoutEffect(() => {
    const context = preview.current?.getContext("2d");
    setPreviewAvailable(context != null);
    if (context == null) return;
    if (!crop.ok) {
      context.clearRect(0, 0, size, size);
      return;
    }
    const pixels = context.createImageData(size, size);
    pixels.data.set(crop.value);
    context.putImageData(pixels, 0, 0);
  }, [crop, size]);
  const status = applying ? "Applying the crop…"
    : stale ? "The tile or document changed. Cancel and import the image again."
    : !crop.ok ? crop.error.message
    : !previewAvailable ? "The crop preview is unavailable."
    : busy ? "The tile is busy; wait before applying this crop."
    : changes.length === 0 ? "This crop matches the selected tile."
    : `${changes.length} changed pixel${changes.length === 1 ? "" : "s"}.`;
  return <CommandScope commands={commands} as="section" aria-label="Tile image import">
    <h2>Import image</h2>
    <p class="tkr-tile-image-name">{fileName} · {image.w} × {image.h} pixels</p>
    <fieldset><legend>{size} × {size} crop from the image's top left</legend>
      <label for={`${id}-crop-x`}>Crop X
        <input ref={firstField} id={`${id}-crop-x`} type="number" min="0" max={Math.max(0, image.w - size)} step="1" required value={x} onInput={(event) => setX(event.currentTarget.value)} />
      </label>
      <label for={`${id}-crop-y`}>Crop Y
        <input id={`${id}-crop-y`} type="number" min="0" max={Math.max(0, image.h - size)} step="1" required value={y} onInput={(event) => setY(event.currentTarget.value)} />
      </label>
    </fieldset>
    <figure>
      <figcaption>Crop for tile {slot}</figcaption>
      <canvas ref={preview} aria-label="Tile image crop" role="img" width={size} height={size} />
    </figure>
    <p role="status">{status}</p>
    <CommandButton command="tilesetImport.apply">Replace Tile {slot}</CommandButton>
    <CommandButton command="tilesetImport.cancel">Cancel</CommandButton>
  </CommandScope>;
}
