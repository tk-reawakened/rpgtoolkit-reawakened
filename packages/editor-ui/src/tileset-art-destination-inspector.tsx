import { defineCommands, type ArtworkEffectRaster, type TileDestinationReview, type TileDestinationService } from "@tk-reawakened/editor-model";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

interface TilesetArtDestinationInspectorProps {
  readonly id: string;
  readonly service: TileDestinationService;
  readonly raster: ArtworkEffectRaster;
  readonly sourceRevision: number;
  readonly sourceTile: number;
  readonly stale: boolean;
  readonly busy: boolean;
  readonly onPendingChange: (pending: boolean) => void;
  readonly onSaved: (path: string, slot: number) => void;
  readonly onCancel: () => void;
}

interface ReviewedDestination {
  readonly fileName: string;
  readonly review: TileDestinationReview;
  readonly sourceRevision: number;
  readonly sourceTile: number;
  readonly raster: ArtworkEffectRaster;
}

interface DestinationCommandContext {
  readonly canReview: boolean;
  readonly canSave: boolean;
  readonly pending: boolean;
  readonly review: () => void;
  readonly save: () => void;
  readonly cancel: () => void;
}

const DESTINATION_COMMANDS = defineCommands<DestinationCommandContext>([
  { id: "tilesetDestination.review", label: "Review destination", description: "Review this project tileset before copying the accepted tile into it.", category: "Edit", enabled: (context) => context.canReview || "Enter a .tst filename and wait for other requests to finish", run: (context) => context.review() },
  { id: "tilesetDestination.save", label: "Save Tile to Tileset", description: "Copy the accepted tile raster into the explicitly reviewed tileset slot.", category: "Edit", enabled: (context) => context.canSave || "Review a destination and choose a valid tile slot first", run: (context) => context.save() },
  { id: "tilesetDestination.cancel", label: "Cancel Tile Destination", description: "Close the destination inspector without changing the destination tileset.", category: "Edit", enabled: (context) => !context.pending || "Wait for the tile copy to finish", run: (context) => context.cancel() },
]);

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function TilesetArtDestinationInspector({ id, service, raster, sourceRevision, sourceTile, stale, busy, onPendingChange, onSaved, onCancel }: TilesetArtDestinationInspectorProps) {
  const [fileName, setFileName] = useState("");
  const [slotText, setSlotText] = useState("");
  const [review, setReview] = useState<ReviewedDestination | null>(null);
  const [reviewPending, setReviewPending] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const slotInput = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const current = useRef({ raster, sourceRevision, sourceTile, stale, busy });
  current.current = { raster, sourceRevision, sourceTile, stale, busy };

  const validName = fileName === fileName.trim() && /^[^./\\][^/\\]*\.tst$/i.test(fileName);
  const destinationCount = review?.review.tileCount ?? 0;
  const slot = slotText === "" ? NaN : Number(slotText);
  const validSlot = Number.isSafeInteger(slot) && slot >= 1 && slot <= destinationCount + 1 && slot <= 32767;
  const identityCurrent = review !== null && review.sourceRevision === sourceRevision && review.sourceTile === sourceTile
    && review.raster === raster && review.fileName === fileName.trim();
  const pending = reviewPending || savePending;
  const canReview = !pending && !stale && !busy && validName;
  const canSave = !pending && !stale && !busy && identityCurrent && validSlot;

  const commands = useEditorCommands(DESTINATION_COMMANDS, {
    canReview,
    canSave,
    pending,
    review: () => {
      if (!canReview) return;
      const thisRequest = ++requestId.current;
      setReview(null);
      setSlotText("");
      setError(null);
      setReviewPending(true);
      const name = fileName.trim();
      void Promise.resolve().then(() => service({ action: "review", fileName: name, sourceRevision, sourceTile })).then((result) => {
        if (thisRequest !== requestId.current) return;
        if (current.current.stale || current.current.busy || current.current.sourceRevision !== sourceRevision || current.current.sourceTile !== sourceTile || current.current.raster !== raster) return;
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setReview({ fileName: name, review: result.value, sourceRevision, sourceTile, raster });
        setSlotText(result.value.tileCount < 32767 ? String(result.value.tileCount + 1) : "");
      }).catch((caught: unknown) => {
        if (thisRequest === requestId.current && !current.current.stale && !current.current.busy) setError(messageOf(caught));
      }).finally(() => {
        if (thisRequest === requestId.current) setReviewPending(false);
      });
    },
    save: () => {
      if (!canSave || review === null) return;
      const captured = review;
      const thisRequest = ++requestId.current;
      setError(null);
      setSavePending(true);
      void Promise.resolve().then(() => service({ action: "save", review: captured.review, sourceRevision: captured.sourceRevision,
        sourceTile: captured.sourceTile, slot, rgba: Array.from(captured.raster.pixels) })).then((result) => {
        if (thisRequest !== requestId.current) return;
        if (!result.ok) {
          setReview(null);
          setSlotText("");
          setError(result.error.message);
          return;
        }
        onPendingChange(false);
        onSaved(result.value.path, slot);
      }).catch((caught: unknown) => {
        if (thisRequest === requestId.current) setError(messageOf(caught));
      }).finally(() => {
        if (thisRequest === requestId.current) setSavePending(false);
      });
    },
    cancel: () => { if (!pending) onCancel(); },
  });

  useLayoutEffect(() => { nameInput.current?.focus(); }, []);
  useLayoutEffect(() => {
    onPendingChange(pending);
    return () => onPendingChange(false);
  }, [onPendingChange, pending]);
  useLayoutEffect(() => {
    if (!pending && document.activeElement === document.body) {
      if (review !== null) slotInput.current?.focus();
      else nameInput.current?.focus();
    }
  }, [pending, review]);
  useLayoutEffect(() => {
    if (stale) {
      setReview(null);
      setSlotText("");
    }
  }, [raster, sourceRevision, sourceTile, stale]);

  return <CommandScope commands={commands} as="section" class="tkr-tile-destination" aria-label="Another tileset destination" onKeyDown={(event) => {
    if (event.key === "Escape" && pending) {
      event.preventDefault();
      event.stopPropagation();
    }
  }}>
    <h3>Another tileset</h3>
    <label for={`${id}-file`}>Tileset filename</label>
    <input ref={nameInput} id={`${id}-file`} name="tilesetFilename" type="text" spellcheck={false} autocapitalize="none" autocorrect="off"
      autocomplete="off" required aria-describedby={`${id}-filename-help`} aria-invalid={fileName !== "" && !validName}
      value={fileName} onInput={(event) => { setFileName(event.currentTarget.value); setReview(null); setSlotText(""); setError(null); }} disabled={pending} />
    <p id={`${id}-filename-help`}>{fileName !== "" && !validName ? "Enter a .tst filename only, without a folder path." : "Enter a .tst filename in this game's Tiles folder."}</p>
    <CommandButton command="tilesetDestination.review" id={`${id}-review`}>Review destination</CommandButton>
    {review === null ? null : <>
      <p role="status">Reviewed {review.review.path}. {review.review.tileCount} tile{review.review.tileCount === 1 ? "" : "s"}; choose a one-based slot to replace or append.</p>
      <label for={`${id}-slot`}>Destination tile</label>
      <input ref={slotInput} id={`${id}-slot`} name="destinationTile" type="number" min="1" max={Math.min(32767, destinationCount + 1)} step="1" required
        value={slotText} aria-invalid={slotText !== "" && !validSlot} aria-describedby={`${id}-slot-help`} disabled={pending}
        onInput={(event) => setSlotText(event.currentTarget.value)} />
      <p id={`${id}-slot-help`}>{destinationCount < 32767 ? `Choose 1–${destinationCount + 1}; ${destinationCount + 1} appends.` : "Tileset is full; choose 1–32,767 to replace a tile."}</p>
      {identityCurrent && validSlot ? <p>{slot <= destinationCount ? `Replace tile ${slot} in ${review.review.path}.` : `Save as tile ${slot} in ${review.review.path}.`}</p> : null}
      <CommandButton command="tilesetDestination.save" id={`${id}-save`}>Save Tile to Tileset</CommandButton>
    </>}
    <CommandButton command="tilesetDestination.cancel">Cancel</CommandButton>
    {stale ? <p class="tkr-tileset-art-error" role="alert">The source tile changed. Review the destination again from the current tile.</p> : busy ? <p role="status">The tile is busy; wait before reviewing or saving this destination.</p> : null}
    {error === null ? null : <p class="tkr-tileset-art-error" role="alert">Destination operation failed: {error}</p>}
  </CommandScope>;
}
