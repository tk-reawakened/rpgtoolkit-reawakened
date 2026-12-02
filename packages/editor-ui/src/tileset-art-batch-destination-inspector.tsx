import { defineCommands, type TileDestinationBatchItem, type TileDestinationReview, type TileDestinationService } from "@tk-reawakened/editor-model";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

interface TilesetArtBatchDestinationInspectorProps {
  readonly id: string;
  readonly service: TileDestinationService;
  readonly items: readonly TileDestinationBatchItem[];
  readonly sourceRevision: number;
  readonly stale: boolean;
  readonly busy: boolean;
  readonly onPendingChange: (pending: boolean) => void;
  readonly onSaved: (path: string, firstSlot: number, count: number) => void;
  readonly onBack: () => void;
  readonly onCancel: () => void;
}

interface ReviewedBatch {
  readonly fileName: string;
  readonly review: TileDestinationReview;
  readonly sourceRevision: number;
  readonly source: readonly TileDestinationBatchItem[];
  readonly items: readonly TileDestinationBatchItem[];
  readonly startSlot: number;
}

interface BatchCommandContext {
  readonly canReview: boolean;
  readonly canSave: boolean;
  readonly pending: boolean;
  readonly review: () => void;
  readonly save: () => void;
  readonly back: () => void;
  readonly cancel: () => void;
}

const BATCH_COMMANDS = defineCommands<BatchCommandContext>([
  { id: "tilesetBatchDestination.review", label: "Review batch destination", description: "Review this project tileset before copying the imported tiles into it.", category: "Edit", enabled: (context) => context.canReview || "Enter a matching filename and valid start slot, then wait for other requests to finish", run: (context) => context.review() },
  { id: "tilesetBatchDestination.save", label: "Save Imported Tiles to Tileset", description: "Copy every imported tile into the explicitly reviewed tileset slots.", category: "Edit", enabled: (context) => context.canSave || "Review this destination and its exact tile slots first", run: (context) => context.save() },
  { id: "tilesetBatchDestination.back", label: "Back to Tile Extraction", description: "Return to the tile extraction draft while keeping it open.", category: "Edit", enabled: (context) => !context.pending || "Wait for the tile request to finish", run: (context) => context.back() },
  { id: "tilesetBatchDestination.cancel", label: "Cancel Batch Destination", description: "Close the batch destination inspector without changing the destination tileset.", category: "Edit", enabled: (context) => !context.pending || "Wait for the tile copy to finish", run: (context) => context.cancel() },
]);

const MAX_SLOT = 32767;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function kindOf(items: readonly TileDestinationBatchItem[]): "iso" | "tst" {
  const first = items[0];
  return first !== undefined && first.width === 64 && first.height === 32 ? "iso" : "tst";
}

function assignSlots(items: readonly TileDestinationBatchItem[], start: number): readonly TileDestinationBatchItem[] {
  return items.map((item, index) => ({ width: item.width, height: item.height, slot: start + index, rgba: item.rgba }));
}

export function TilesetArtBatchDestinationInspector({ id, service, items, sourceRevision, stale, busy, onPendingChange, onSaved, onBack, onCancel }: TilesetArtBatchDestinationInspectorProps) {
  const [fileName, setFileName] = useState("");
  const [slotText, setSlotText] = useState("");
  const [review, setReview] = useState<ReviewedBatch | null>(null);
  const [reviewPending, setReviewPending] = useState(false);
  const [savePending, setSavePending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [noChange, setNoChange] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const slotInput = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const current = useRef({ items, sourceRevision, stale, busy });
  current.current = { items, sourceRevision, stale, busy };

  const kind = kindOf(items);
  const extension = kind === "iso" ? ".iso" : ".tst";
  const validName = fileName === fileName.trim() && /^[^./\\][^/\\]*\.(tst|iso)$/i.test(fileName) && fileName.toLowerCase().endsWith(extension);
  const start = slotText === "" ? NaN : Number(slotText);
  const lastAppend = Math.min(MAX_SLOT, (review?.review.tileCount ?? MAX_SLOT - 1) + 1);
  const validSlot = Number.isSafeInteger(start) && start >= 1 && start <= lastAppend
    && start + items.length - 1 <= MAX_SLOT
    && (review === null || start <= Math.min(MAX_SLOT, review.review.tileCount + 1));
  const identityCurrent = review !== null && review.sourceRevision === sourceRevision && review.source === items
    && review.fileName === fileName.trim() && review.startSlot === start;
  const pending = reviewPending || savePending;
  const ready = items.length > 0 && !stale && !busy;
  const canReview = !pending && ready && validName && validSlot;
  const canSave = !pending && ready && identityCurrent && validSlot;

  const commands = useEditorCommands(BATCH_COMMANDS, {
    canReview,
    canSave,
    pending,
    review: () => {
      if (!canReview) return;
      const thisRequest = ++requestId.current;
      setReview(null);
      setError(null);
      setSaved(null);
      setNoChange(null);
      setReviewPending(true);
      const name = fileName.trim();
      const source = items;
      const assigned = assignSlots(source, start);
      void Promise.resolve().then(() => service({ action: "review-batch", fileName: name, sourceRevision, items: assigned })).then((result) => {
        if (thisRequest !== requestId.current) return;
        if (current.current.stale || current.current.busy || current.current.sourceRevision !== sourceRevision || current.current.items !== source) return;
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setReview({ fileName: name, review: result.value, sourceRevision, source, items: assigned, startSlot: start });
      }).catch((caught: unknown) => {
        if (thisRequest === requestId.current && !current.current.stale && !current.current.busy) setError(messageOf(caught));
      }).finally(() => {
        if (thisRequest === requestId.current) setReviewPending(false);
      });
    },
    save: () => {
      if (!canSave || review === null) return;
      const captured = review;
      const firstSlot = captured.startSlot;
      const thisRequest = ++requestId.current;
      setError(null);
      setNoChange(null);
      setSavePending(true);
      void Promise.resolve().then(() => service({ action: "save-batch", review: captured.review, sourceRevision: captured.sourceRevision, items: captured.items })).then((result) => {
        if (thisRequest !== requestId.current) return;
        if (!result.ok) {
          setReview(null);
          if (result.error.message.startsWith("No changes needed;")) setNoChange(result.error.message);
          else setError(result.error.message);
          return;
        }
        setSaved(`Saved ${captured.items.length} tile${captured.items.length === 1 ? "" : "s"} to ${result.value.path} starting at slot ${firstSlot}.`);
        setReview(null);
        setSlotText("");
        onPendingChange(false);
        onSaved(result.value.path, firstSlot, captured.items.length);
      }).catch((caught: unknown) => {
        if (thisRequest === requestId.current) setError(messageOf(caught));
      }).finally(() => {
        if (thisRequest === requestId.current) setSavePending(false);
      });
    },
    back: () => { if (!pending) onBack(); },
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
    if (stale || (review !== null && review.source !== items)) setReview(null);
  }, [items, sourceRevision, stale]);


  const count = items.length;
  return <CommandScope commands={commands} as="section" class="tkr-tile-destination" aria-label="Import tiles into another tileset" onKeyDown={(event) => {
    if (event.key === "Escape" && pending) {
      event.preventDefault();
      event.stopPropagation();
    }
  }}>
    <h3>Import into a tileset</h3>
    <p>{count} imported tile{count === 1 ? "" : "s"} ({kind === "iso" ? "isometric" : "square"}) will be saved in order.</p>
    <label for={`${id}-file`}>Tileset filename</label>
    <input ref={nameInput} id={`${id}-file`} name="tilesetFilename" type="text" spellcheck={false} autocapitalize="none" autocorrect="off"
      autocomplete="off" required aria-describedby={`${id}-filename-help`} aria-invalid={fileName !== "" && !validName}
      value={fileName} onInput={(event) => { setFileName(event.currentTarget.value); setReview(null); setError(null); setSaved(null); setNoChange(null); }} disabled={pending} />
    <p id={`${id}-filename-help`}>{fileName !== "" && !validName ? `Enter a ${extension} filename only, without a folder path.` : `Enter a ${extension} filename in this game's Tiles folder.`}</p>
    <label for={`${id}-slot`}>Start slot</label>
    <input ref={slotInput} id={`${id}-slot`} name="startSlot" type="number" min="1" max={MAX_SLOT} step="1" required
      value={slotText} aria-invalid={slotText !== "" && !validSlot} aria-describedby={`${id}-slot-help`} disabled={pending}
      onInput={(event) => { setSlotText(event.currentTarget.value); setReview(null); setError(null); setSaved(null); setNoChange(null); }} />
    <p id={`${id}-slot-help`}>{`Choose a start slot from 1–${MAX_SLOT}; ${count} tile${count === 1 ? "" : "s"} fill consecutive slots and must end by ${MAX_SLOT}.`}</p>
    <CommandButton command="tilesetBatchDestination.review" id={`${id}-review`}>Review destination</CommandButton>
    {review === null ? null : <>
      <p role="status">Reviewed {review.review.path}. {review.review.tileCount} tile{review.review.tileCount === 1 ? "" : "s"}; revision {review.review.revision ?? "new file"}.</p>
      {identityCurrent && validSlot ? <p>{`Save ${count} tile${count === 1 ? "" : "s"} as slots ${start}–${start + count - 1} in ${review.review.path}; existing slots in that range are replaced.`}</p> : null}
      <CommandButton command="tilesetBatchDestination.save" id={`${id}-save`}>Save Imported Tiles to Tileset</CommandButton>
    </>}
    <CommandButton command="tilesetBatchDestination.back" id={`${id}-back`}>Back to extraction</CommandButton>
    <CommandButton command="tilesetBatchDestination.cancel">Cancel</CommandButton>
    {stale ? <p class="tkr-tileset-art-error" role="alert">The imported tiles changed. Review the destination again.</p> : busy ? <p role="status">The editor is busy; wait before reviewing or saving this destination.</p> : null}
    {saved === null ? null : <p role="status">{saved}</p>}
    {noChange === null ? null : <p role="status">{noChange}</p>}
    {error === null ? null : <p class="tkr-tileset-art-error" role="alert">Destination operation failed: {error}</p>}
  </CommandScope>;
}
