import { artworkEffectChanges, cropTilesetImport, defineCommands, type ArtworkEffectRaster, type TileDestinationService, type TilesetArtCommand } from "@tk-reawakened/editor-model";
import type { DecodedTexture } from "@tk-reawakened/core";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { TilesetArtDestinationInspector } from "./tileset-art-destination-inspector.tsx";

interface TilesetArtImportPanelProps {
  readonly fileName: string;
  readonly image: DecodedTexture;
  readonly size: 16 | 32;
  readonly tile: ArtworkEffectRaster | null;
  readonly replaceSlot: number;
  readonly appendSlot: number;
  readonly id: string;
  readonly sourceRevision: number;
  readonly sourceTile: number;
  readonly stale: boolean;
  readonly busy: boolean;
  readonly applying: boolean;
  readonly tileDestination?: TileDestinationService;
  readonly onPendingChange: (pending: boolean) => void;
  readonly onSaved: (path: string, slot: number) => void;
  readonly onApply: (command: TilesetArtCommand) => void;
  readonly onCancel: () => void;
}

export const TILESET_IMPORT_COMMANDS = defineCommands<{
  readonly canApply: boolean;
  readonly applying: boolean;
  readonly apply: () => void;
  readonly cancel: () => void;
}>([
  { id: "tilesetImport.apply", label: "Apply Tile Image Crop", description: "Replace or append the reviewed crop at the indicated slot as one undoable edit.", category: "Edit",
    enabled: (context) => context.canApply || "Review a valid crop and tileset slot", run: (context) => context.apply() },
  { id: "tilesetImport.cancel", label: "Cancel Tile Image Import", description: "Close the import preview without changing the tileset or image.", category: "Edit",
    enabled: (context) => !context.applying || "Wait for the tile edit to finish", run: (context) => context.cancel() },
]);

export function TilesetArtImportPanel({ fileName, image, size, tile, replaceSlot, appendSlot, id, sourceRevision, sourceTile, stale, busy, applying, tileDestination, onPendingChange, onSaved, onApply, onCancel }: TilesetArtImportPanelProps) {
  const [destination, setDestination] = useState<"replace" | "append" | "another">(tile === null ? "append" : "replace");
  const [x, setX] = useState("0");
  const [y, setY] = useState("0");
  const [previewAvailable, setPreviewAvailable] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const appending = destination === "append";
  const slot = appending ? appendSlot : replaceSlot;
  const crop = useMemo(() => cropTilesetImport(image, size, x === "" ? NaN : Number(x), y === "" ? NaN : Number(y)), [image, size, x, y]);
  const destinationRaster = useMemo(() => crop.ok ? { width: size, height: size, pixels: crop.value } : null, [crop, size]);
  const changes = useMemo(() => crop.ok && tile !== null && destination === "replace" ? artworkEffectChanges(tile, crop.value) : [], [crop, destination, tile]);
  const canAppend = appendSlot <= 32767;
  const canApply = destination !== "another" && !stale && !busy && previewAvailable && crop.ok && (appending ? canAppend : changes.length > 0);
  const commands = useEditorCommands(TILESET_IMPORT_COMMANDS, {
    canApply, applying,
    apply: () => {
      if (!canApply || !crop.ok) return;
      onApply(appending ? { type: "append-tileset-tile", size, rgba: Array.from(crop.value) }
        : { type: "paint-tileset-pixels", tile: replaceSlot - 1, changes });
    },
    cancel: onCancel,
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
  const status = applying && destination === "another" ? "Reviewing or saving the destination…"
    : applying ? "Applying the crop…"
    : stale ? "The tile or document changed. Cancel and import the image again."
    : !crop.ok ? crop.error.message
    : !previewAvailable ? "The crop preview is unavailable."
    : busy ? "The tile is busy; wait before applying this crop."
    : destination === "another" ? "This accepted crop will be copied to the reviewed destination tileset."
    : appending ? canAppend ? `Add this crop as tile ${slot}.` : "A legacy tileset can contain at most 32,767 tiles."
    : changes.length === 0 ? "This crop matches the selected tile."
    : `${changes.length} changed pixel${changes.length === 1 ? "" : "s"}.`;
  return <CommandScope commands={commands} as="section" aria-label="Tile image import">
    <h2>Import image</h2>
    <p class="tkr-tile-image-name">{fileName} · {image.w} × {image.h} pixels</p>
    <label for={`${id}-destination`}>Import destination
      <select id={`${id}-destination`} value={destination} disabled={applying} onChange={(event) => setDestination(event.currentTarget.value as "replace" | "append" | "another") }>
        {tile !== null && <option value="replace">Replace tile {replaceSlot}</option>}
        <option value="append" disabled={!canAppend}>{canAppend ? `Append tile ${appendSlot}` : "Tileset full (32,767 tiles)"}</option>
        <option value="another" disabled={tileDestination === undefined}>Another tileset</option>
      </select>
    </label>
    <fieldset><legend>{size} × {size} crop from the image's top left</legend>
      <label for={`${id}-crop-x`}>Crop X
        <input ref={firstField} id={`${id}-crop-x`} type="number" min="0" max={Math.max(0, image.w - size)} step="1" required value={x} disabled={applying} onInput={(event) => setX(event.currentTarget.value)} />
      </label>
      <label for={`${id}-crop-y`}>Crop Y
        <input id={`${id}-crop-y`} type="number" min="0" max={Math.max(0, image.h - size)} step="1" required value={y} disabled={applying} onInput={(event) => setY(event.currentTarget.value)} />
      </label>
    </fieldset>
    <figure>
      <figcaption>Tile image crop</figcaption>
      <canvas ref={preview} aria-label="Tile image crop" role="img" width={size} height={size} />
    </figure>
    <p role="status">{status}</p>
    {destination === "another" && tileDestination !== undefined && destinationRaster !== null && previewAvailable
      ? <TilesetArtDestinationInspector id={`${id}-destination`} service={tileDestination} raster={destinationRaster}
        sourceRevision={sourceRevision} sourceTile={sourceTile} stale={stale} busy={busy} onPendingChange={onPendingChange} onSaved={onSaved} onCancel={onCancel} />
      : destination === "another" && tileDestination === undefined ? <p role="note">Another-tileset saving is unavailable in this host.</p>
      : destination === "another" ? null
      : <CommandButton command="tilesetImport.apply">{appending ? "Append" : "Replace"} Tile {slot}</CommandButton>}
    {destination !== "another" || tileDestination === undefined || destinationRaster === null || !previewAvailable
      ? <CommandButton command="tilesetImport.cancel">Cancel</CommandButton> : null}
  </CommandScope>;
}
