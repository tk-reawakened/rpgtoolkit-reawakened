import { heldText } from "./field-undo.ts";
import { useSaveState } from "./save-state.ts";
import { createEditTracker, defineCommands, previewArtworkSource, type ApplyResult, type ArtworkPixelAuthoring, type ArtworkPixelPreviewResult, type ArtworkSourceCommand, type ArtworkSourceSnapshot, type PendingEdits } from "@tk-reawakened/editor-model";
import { whileFieldsWait, useNotSavedLine } from "./field-drafts.tsx";
import { usePropertyFields } from "./property-fields.tsx";
import { platformError, type Capability, type DocumentEdited, type FileSystemService, type ReadSignal } from "@tk-reawakened/platform-services";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { ArtworkPixelEditor } from "./artwork-pixel-editor.tsx";
import { ArtworkRegionMap } from "./artwork-region-map.tsx";
import type { ViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { NativeRegionBrushAuthoring } from "./native-region-brush-port.ts";
import { reloadReason } from "./document-status.tsx";

export type ArtworkSourceViewDocument = ViewDocument<ArtworkSourceSnapshot, ArtworkSourceCommand>;
interface ArtworkSourceCommandContext {
  readonly canSave: boolean;
  readonly canDuplicateFrame: boolean;
  readonly canUpgradePre2: boolean;
  readonly canAnswerConflict: boolean;
  readonly canReload: true | string;
  readonly canPreviewRecipeDraft: boolean;
  readonly canApplyRecipeDraft: boolean;
  readonly canCancelRecipeDraft: boolean;
  save(): void;
  duplicateFrame(): void;
  upgradePre2(): void;
  keepMine(): void;
  useDisk(): void;
  previewRecipeDraft(): void;
  applyRecipeDraft(): void;
  cancelRecipeDraft(): void;
  readonly canShowUnapplied: boolean;
  showUnapplied(): void;
}

const ARTWORK_SOURCE_COMMANDS = defineCommands<ArtworkSourceCommandContext>([
  { id: "artworkSource.upgradePre2", label: "Upgrade to pre.2", description: "Upgrade this source explicitly. Existing recipe inputs get identity transforms and no recolouring; undo restores the pre.1 source.", category: "Edit",
    enabled: (context) => context.canUpgradePre2 || "Resolve unapplied edits and pending work first, or this source is already pre.2.", run: (context) => context.upgradePre2() },
  { id: "artworkSource.save", label: "Save", description: "Write this artwork source as it is now, with text still being typed. A crop, canvas or recipe change must be applied or discarded first.", category: "File",
    enabled: (context) => context.canSave || "A crop, canvas or recipe change must be applied or discarded first, or the file is read only.", run: (context) => context.save() },
  { id: "artworkSource.duplicateFrame", label: "Duplicate frame", description: "Make a separate frame you can edit without changing the original. The copy gets a fresh ID and retains its cels, crops, recipe and overrides.", category: "Edit",
    enabled: (context) => context.canDuplicateFrame || "Apply or discard crop, canvas and recipe changes and finish pending edits before duplicating; unsaved pixel edits cannot be copied.", run: (context) => context.duplicateFrame() },
  { id: "artworkSource.keepMine", label: "Keep my version", description: "Answer the disk conflict with the artwork in this editor. The version on disk is not read.", category: "File",
    enabled: (context) => context.canAnswerConflict || "There is no conflict to answer now.", run: (context) => context.keepMine() },
  { id: "artworkSource.useDisk", label: "Use the version on disk", description: "Replace the artwork in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canReload, run: (context) => context.useDisk() },
  { id: "artworkSource.showUnapplied", label: "Show unapplied change", description: "Select the frame that holds a crop or recipe change you have not applied, so you can apply or discard it there. Nothing in the artwork changes.", category: "View",
    enabled: (context) => context.canShowUnapplied || "No other frame holds an unapplied change.", run: (context) => context.showUnapplied() },
  { id: "artworkSource.previewRecipeDraft", label: "Preview recipe draft", description: "Preview the composed recipe and overrides you typed without accepting an edit or changing saved bytes.", category: "Edit",
    enabled: (context) => context.canPreviewRecipeDraft || "Enter valid recipe and override JSON for the selected frame first.", run: (context) => context.previewRecipeDraft() },
  { id: "artworkSource.applyRecipeDraft", label: "Apply recipe draft", description: "Accept both selected-frame recipe and override drafts as one undoable artwork edit.", category: "Edit",
    enabled: (context) => context.canApplyRecipeDraft || "Preview valid recipe and override JSON for the selected frame first.", run: (context) => context.applyRecipeDraft() },
  { id: "artworkSource.cancelRecipeDraft", label: "Cancel recipe draft", description: "Discard the selected-frame recipe and override text and restore the accepted preview.", category: "Edit",
    enabled: (context) => context.canCancelRecipeDraft || "There is no selected-frame recipe draft to cancel.", run: (context) => context.cancelRecipeDraft() },
]);

export interface ArtworkSourceViewProps {
  readonly doc: ArtworkSourceViewDocument;
  readonly capabilities: ReadonlySet<Capability>;
  readonly pendingEdits: PendingEdits;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly previewStorage: Pick<FileSystemService, "listProject" | "readProjectBounded"> | null;
  readonly nativeRegionBrushAuthoring: NativeRegionBrushAuthoring | null;
  readonly nativeArtworkPixelAuthoring: ArtworkPixelAuthoring | null;
}
type ArtworkMode = "pixels" | "regions";
interface ArtworkModeActions { readonly select: (mode: ArtworkMode) => void; readonly mode: ArtworkMode; readonly pixelsAvailable: boolean }
const ARTWORK_MODE_COMMANDS = defineCommands<ArtworkModeActions>([
  { id: "artworkSource.pixelsMode", label: "Pixels", description: "Switch to native pixel painting and editing. Crop commands stay unavailable until Named regions.", category: "Edit", keys: "1",
    enabled: actions => actions.pixelsAvailable || "Native pixel editing is unavailable in this host", run: actions => actions.select("pixels") },
  { id: "artworkSource.regionsMode", label: "Named regions", description: "Switch to named-region crop and geometry editing. Your pixel frame, layer and view stay as they were.", category: "Edit", keys: "2", run: actions => actions.select("regions") },
]);
type ArtworkCollection = "layers" | "regions" | "frames";
/** Proposals only: a crop, a canvas size and a recipe are previewed and applied whole. Single properties are `usePropertyFields`. */
type Drafts = Readonly<Record<string, string>>;
const draftKey = (namespace: string, recordId: string, property: string): string => JSON.stringify([namespace, recordId, property]);
/**
 * What the proposals not applied yet belong to: a frame ID each, or null for the canvas. One whose frame or crop is gone,
 * by an undo say, has no box left to discard it in, so it counts for nothing until a redo brings that back.
 */
const openProposals = (artwork: ArtworkSourceSnapshot["artwork"], drafts: Drafts): (string | null)[] => {
  const homes = new Map<string, string | null>([[JSON.stringify(["geometry", "@canvas"]), null]]);
  for (const { id, regions } of artwork.frames) {
    homes.set(JSON.stringify(["structured", id]), id);
    for (const { region } of regions) homes.set(JSON.stringify(["geometry", `${id}:${region}`]), id);
  }
  return Object.keys(drafts).flatMap((key) => {
    const home = homes.get(JSON.stringify((JSON.parse(key) as string[]).slice(0, 2)));
    return home === undefined ? [] : [home];
  });
};
const problem = (error: unknown): string => error instanceof Error ? error.message : String(error);
const isFiniteJsonValue = (value: unknown): boolean => {
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isFiniteJsonValue);
  if (value !== null && typeof value === "object") return Object.values(value).every(isFiniteJsonValue);
  return true;
};
const UNAVAILABLE_PREVIEW_STORAGE: Pick<FileSystemService, "listProject" | "readProjectBounded"> = {
  listProject: async () => platformError("unavailable", "This host cannot safely stream artwork dependencies. Source editing and the geometry map remain available."),
  readProjectBounded: async () => platformError("unavailable", "This host cannot safely stream artwork dependencies. Source editing and the geometry map remain available."),
};

interface RegionCropContext {
  readonly enabled: boolean;
  readonly cropMode: boolean;
  readonly hasDraft: boolean;
  readonly apply: () => void;
  readonly discard: () => void;
}
const REGION_CROP_COMMANDS = defineCommands<RegionCropContext>([
  { id: "artworkSource.applyRegionCrop", label: "Apply artwork region crop", description: "Save the edited bounds of this frame's existing artwork region.", category: "Edit",
    enabled: (context) => !context.cropMode ? "Switch to Named regions to edit crop geometry" : context.enabled || "The artwork source cannot be edited now", run: (context) => context.apply() },
  { id: "artworkSource.discardRegionCrop", label: "Discard crop changes", description: "Discard only this region's unapplied crop and show the accepted one.", category: "Edit",
    enabled: (context) => context.hasDraft || "There are no crop changes to discard", run: (context) => context.discard() },
]);

type CropRect = readonly [number, number, number, number];
type CanvasSize = ArtworkSourceSnapshot["artwork"]["canvas"];
type ArtworkRecipeValue = ArtworkSourceSnapshot["artwork"]["frames"][number]["recipe"];
type ArtworkOverridesValue = ArtworkSourceSnapshot["artwork"]["frames"][number]["overrides"];
const CROP_AXES = ["X", "Y", "Width", "Height"] as const;
const CANVAS_AXES = ["Width", "Height"] as const;
interface GeometryDraft<T extends readonly number[]> {
  readonly value: (axis: string, actual: number) => string;
  readonly revision: (axis: string) => number;
  readonly hasDraft: boolean;
  readonly baseline: T | undefined;
  readonly setValue: (axis: string, value: string) => void;
  readonly accepted: (revisions: readonly number[], geometry: T) => void;
  readonly discardDraft: () => void;
}
interface RegionCropEditorProps extends GeometryDraft<CropRect> {
  readonly frameId: string;
  readonly regionId: string;
  readonly rect: CropRect;
  readonly canvas: CanvasSize;
  readonly disabled: boolean;
  readonly cropMode: boolean;
  readonly run: (command: ArtworkSourceCommand) => Promise<boolean>;
  readonly report: (message: string) => void;
}
function RegionCropEditor({ frameId, regionId, rect, canvas, disabled, cropMode, value, revision, hasDraft, baseline, setValue, run, accepted, discardDraft, report }: RegionCropEditorProps) {
  const axes = CROP_AXES;
  const apply = (): void => {
    if (hasDraft && baseline !== undefined && axes.some((_, index) => baseline[index] !== rect[index])) {
      report(`The ${regionId} crop changed elsewhere (draft baseline ${baseline.join(",")}, current ${rect.join(",")}). Your draft is preserved. Discard it explicitly or re-enter the crop against the current geometry.`);
      return;
    }
    const next = axes.map((axis, index) => {
      const raw = value(axis, rect[index]!);
      return raw.trim() === "" || !Number.isInteger(Number(raw)) ? null : Number(raw);
    });
    if (next.some((coordinate) => coordinate === null) || next[2]! < 1 || next[3]! < 1
      || next[0]! + next[2]! > canvas[0] || next[1]! + next[3]! > canvas[1]) {
      report(`The ${regionId} crop must have a positive size wholly within the canvas.`);
      return;
    }
    const revisions = axes.map(revision);
    const command: ArtworkSourceCommand = {
      type: "set-artwork-source-region-rect", frameId, regionId,
      previousRect: hasDraft && baseline !== undefined ? baseline : rect,
      rect: next as unknown as CropRect,
    };
    void run(command).then((wasAccepted) => { if (wasAccepted) accepted(revisions, next as unknown as CropRect); });
  };
  const stale = hasDraft && baseline !== undefined && axes.some((_, index) => baseline[index] !== rect[index]);
  const commands = useEditorCommands(REGION_CROP_COMMANDS, { enabled: !disabled, cropMode, hasDraft, apply, discard: () => {
    discardDraft();
    report(`The ${regionId} crop draft was discarded.`);
  } });
  return <CommandScope as="fieldset" data-tkr-editor="Artwork region" data-artwork-frame={frameId} data-artwork-region={regionId} commands={commands}>
    <legend>{regionId} crop</legend>
    {axes.map((axis, index) => <label key={axis}>
      {axis}{" "}<input type="number" name={axis.toLowerCase()} min={axis === "Width" || axis === "Height" ? 1 : 0}
        max={canvas[axis === "X" || axis === "Width" ? 0 : 1]}
        value={value(axis, rect[index]!)} disabled={disabled} {...heldText(value(axis, rect[index]!) !== String(rect[index]))} onInput={(event) => setValue(axis, event.currentTarget.value)} />
    </label>)}
    <CommandButton command="artworkSource.applyRegionCrop">Apply crop</CommandButton>
    {stale && <p role="status">This crop changed elsewhere. Your draft is preserved; discard it explicitly before re-entering the crop.</p>}
    {hasDraft && <CommandButton command="artworkSource.discardRegionCrop">Discard crop changes</CommandButton>}
  </CommandScope>;
}

interface CanvasGrowthContext {
  readonly enabled: boolean;
  readonly hasDraft: boolean;
  readonly apply: () => void;
  readonly discard: () => void;
}
const CANVAS_GROWTH_COMMANDS = defineCommands<CanvasGrowthContext>([
  { id: "artworkSource.growCanvas", label: "Grow artwork canvas", description: "Add space at the right and bottom using the inspector's whole-pixel dimensions. Keep existing artwork and named crops unchanged; undo both dimensions together.", category: "Edit",
    enabled: (context) => context.enabled || "The artwork source cannot be edited now", run: (context) => context.apply() },
  { id: "artworkSource.discardCanvasGrowth", label: "Discard artwork canvas changes", description: "Discard only the unapplied canvas dimensions and show the accepted size.", category: "Edit",
    enabled: (context) => context.hasDraft || "There are no canvas changes to discard", run: (context) => context.discard() },
]);
interface CanvasGrowthEditorProps extends GeometryDraft<CanvasSize> {
  readonly canvas: CanvasSize;
  readonly disabled: boolean;
  readonly run: (command: ArtworkSourceCommand) => Promise<boolean>;
  readonly report: (message: string) => void;
}
function CanvasGrowthEditor({ canvas, disabled, value, revision, hasDraft, baseline, setValue, run, accepted, discardDraft, report }: CanvasGrowthEditorProps) {
  const stale = hasDraft && baseline !== undefined && CANVAS_AXES.some((_, index) => baseline[index] !== canvas[index]);
  const apply = (): void => {
    if (stale) {
      report("The canvas changed elsewhere. Your draft is preserved; discard it before re-entering the dimensions.");
      return;
    }
    const width = value("Width", canvas[0]), height = value("Height", canvas[1]);
    if (width.trim() === "" || height.trim() === "" || !Number.isInteger(Number(width)) || !Number.isInteger(Number(height))) {
      report("Canvas width and height must be whole numbers.");
      return;
    }
    const next: CanvasSize = [Number(width), Number(height)];
    const revisions = CANVAS_AXES.map(revision);
    void run({ type: "grow-artwork-source-canvas", previousCanvas: hasDraft && baseline !== undefined ? baseline : canvas, canvas: next })
      .then((wasAccepted) => { if (wasAccepted) accepted(revisions, next); });
  };
  const commands = useEditorCommands(CANVAS_GROWTH_COMMANDS, { enabled: !disabled, hasDraft, apply, discard: () => {
    discardDraft();
    report("The canvas draft was discarded.");
  } });
  return <CommandScope as="fieldset" data-tkr-editor="Artwork canvas" data-artwork-canvas-growth="" commands={commands}>
    <legend>Canvas size</legend>
    {CANVAS_AXES.map((axis, index) => <label key={axis}>
      {axis}{" "}<input type="number" name={`canvas-${axis.toLowerCase()}`} aria-label={`Canvas ${axis.toLowerCase()}`}
        min={canvas[index]!} max={8192} value={value(axis, canvas[index]!)} disabled={disabled} {...heldText(value(axis, canvas[index]!) !== String(canvas[index]))}
        onInput={(event) => setValue(axis, event.currentTarget.value)} />
    </label>)}
    <p>Add space at the right and bottom. Existing artwork and named crops keep their positions and sizes.</p>
    <CommandButton command="artworkSource.growCanvas">Grow canvas</CommandButton>
    {hasDraft && <CommandButton command="artworkSource.discardCanvasGrowth">Discard canvas changes</CommandButton>}
    {stale && <p role="status">The canvas changed elsewhere. Your draft is preserved; discard it before re-entering the dimensions.</p>}
  </CommandScope>;
}

export function ArtworkSourceView({ doc, capabilities, pendingEdits, onEdited, previewStorage, nativeRegionBrushAuthoring, nativeArtworkPixelAuthoring }: ArtworkSourceViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const recipeEditingAvailable = capabilities.has("artworkSourceRecipeEditing");
  const assetRevision = useContext(AssetRefreshContext);
  const [recipePreview, setRecipePreview] = useState<{ readonly frameId: string; readonly revision: number; readonly assetRevision: number; readonly result: ArtworkPixelPreviewResult } | null>(null);
  const recipePreviewRequest = useRef(0);
  const recipePreviewAbort = useRef<AbortController | null>(null);
  const invalidateRecipePreview = (): void => {
    recipePreviewRequest.current += 1;
    recipePreviewAbort.current?.abort();
    recipePreviewAbort.current = null;
    setRecipePreview(null);
    setMessage((current) => current === "Recipe and override draft previewed. The accepted working copy is unchanged." ? null : current);
  };
  const loadPreview = useMemo(() => (frameId: string, signal: ReadSignal) => {
    if (recipePreview?.frameId === frameId && recipePreview.revision === snapshot.editRevision
      && recipePreview.assetRevision === assetRevision) return Promise.resolve(recipePreview.result);
    return nativeArtworkPixelAuthoring !== null
      ? nativeArtworkPixelAuthoring.preview({ revision: snapshot.editRevision, frameId, layerId: null, projection: "composite" }, signal)
      : previewArtworkSource({
        projectId: doc.identity.projectId, sourcePath: doc.identity.path, sourceText: snapshot.sourceText,
        frameId, fs: previewStorage ?? UNAVAILABLE_PREVIEW_STORAGE, signal,
      });
  }, [doc.identity.projectId, doc.identity.path, snapshot.sourceText, snapshot.editRevision, previewStorage, nativeArtworkPixelAuthoring, assetRevision, recipePreview]);
  const submitted = useRef(createEditTracker());
  const queue = useRef(Promise.resolve());
  useLayoutEffect(() => () => {
    if (nativeArtworkPixelAuthoring === null) return;
    const pending = queue.current;
    void pending.then(() => nativeArtworkPixelAuthoring.dispose(), () => nativeArtworkPixelAuthoring.dispose());
  }, [nativeArtworkPixelAuthoring]);
  useLayoutEffect(() => {
    invalidateRecipePreview();
  }, [doc.identity.key, snapshot.editRevision, assetRevision]);
  useLayoutEffect(() => () => {
    recipePreviewRequest.current += 1;
    recipePreviewAbort.current?.abort();
    recipePreviewAbort.current = null;
  }, []);
  const pendingRegionNames = useRef(new Set<string>());
  const pendingRegionIds = useRef(new Set<string>());
  const revisions = useRef<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Drafts>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const geometryBases = useRef<Record<string, { value: readonly number[] }>>({});
  const dirtyGeometryAxes = useRef(new Set<string>());
  const [message, setMessage] = useState<string | null>(null);
  useNotSavedLine(pendingEdits, setMessage);
  const [resolving, setResolving] = useState(false);
  // A host without a pixel port has no canvas to edit, so it shows the crop tools it can offer (see activeMode).
  const [mode, setMode] = useState<ArtworkMode>("pixels");
  // Pixels and Named regions are two views of one frame, so the selection lives here and both children follow it.
  const [frameId, setFrameId] = useState(snapshot.artwork.frames[0]?.id ?? "");
  const sharedFrameId = snapshot.artwork.frames.some((candidate) => candidate.id === frameId) ? frameId : snapshot.artwork.frames[0]?.id ?? "";
  const sharedFrameRef = useRef(sharedFrameId);
  sharedFrameRef.current = sharedFrameId;
  const selectFrame = (nextFrameId: string): void => {
    if (nextFrameId === sharedFrameId) return;
    invalidateRecipePreview();
    setFrameId(nextFrameId);
  };
  const pixelsAvailable = nativeArtworkPixelAuthoring !== null;
  const activeMode: ArtworkMode = pixelsAvailable ? mode : "regions";
  const modeCommands = useEditorCommands(ARTWORK_MODE_COMMANDS, { mode: activeMode, pixelsAvailable, select: setMode });
  const inspector = useRef<HTMLElement>(null);
  const nativeBrushAbort = useRef<AbortController | null>(null);
  const nativeBrushRequestId = useRef(0);
  const nativeBrushViewAlive = useRef(true);
  const nativeBrushSourceText = useRef(snapshot.sourceText);
  const nativeBrushActionPending = useRef(false);
  const nativeSelection = useRef<{ readonly frameId: string; readonly regionId: string | null }>({
    frameId: doc.getSnapshot().artwork.frames[0]?.id ?? "", regionId: null,
  });
  const [nativeBrushFileName, setNativeBrushFileName] = useState("region-brush");
  const [nativeBrushPath, setNativeBrushPath] = useState<string | null>(null);
  const [nativeBrushCreating, setNativeBrushCreating] = useState(false);
  const nativeBrushCreatingRef = useRef(false);
  const [nativeBrushMessage, setNativeBrushMessage] = useState("");
  const pendingFrameIds = useRef(new Set<string>());
  const pendingFrameNames = useRef(new Set<string>());
  nativeBrushCreatingRef.current = nativeBrushCreating;
  const discardDrafts = (): void => {
    invalidateRecipePreview();
    setDrafts({});
    geometryBases.current = {};
    dirtyGeometryAxes.current.clear();
  };
  useLayoutEffect(() => pendingEdits.register({
    busy: () => submitted.current.busy(),
    holdsDraft: () => openProposals(doc.getSnapshot().artwork, draftsRef.current).length > 0,
    refusal: (reason) => (reason === "explicit" || reason === "guard" || reason === "package-preflight")
      && openProposals(doc.getSnapshot().artwork, draftsRef.current).length > 0
      ? "Apply or discard the crop, canvas or recipe changes before saving or packaging."
      : null,
    idle: async (reason) => {
      await submitted.current.idle(reason);
      if (reason === "revert") discardDrafts();
    },
  }), [pendingEdits]);
  const run = (command: ArtworkSourceCommand, shouldRun: () => boolean = () => true, report: (message: string | null) => void = setMessage): Promise<boolean> => {
    const finish = submitted.current.begin();
    const operation = queue.current.then(async () => {
      try {
        if (!shouldRun()) return false;
        const result = await doc.apply(command);
        if (!result.ok) { report(result.rejection.message); return false; }
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Edit artwork source" });
        report(null);
        return true;
      } catch (error) { report(problem(error)); return false; }
      finally { finish(); }
    });
    queue.current = operation.then(() => undefined);
    return operation;
  };
  const properties = usePropertyFields({
    pendingEdits,
    readOnly: snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving,
    stored: (key) => {
      const [collection, recordId, property] = JSON.parse(key) as [ArtworkCollection, string, string];
      const record = doc.getSnapshot().artwork[collection].find((candidate) => candidate.id === recordId);
      return record === undefined ? null : (record as unknown as Record<string, string | number>)[property] ?? null;
    },
    problem: (key, value) => {
      if (typeof value === "string") return value.trim() === "" ? "Enter a name." : null;
      const property = (JSON.parse(key) as [ArtworkCollection, string, string])[2];
      if (property === "opacity") return Number.isInteger(value) && value >= 0 && value <= 255 ? null : "Enter a whole number from 0 to 255.";
      return Number.isInteger(value) && value > 0 ? null : "Enter a whole number of at least 1.";
    },
    send: async (key, next) => {
      const [collection, recordId, property] = JSON.parse(key) as [ArtworkCollection, string, string];
      let reason: string | null = null;
      const accepted = await run({ type: "set-artwork-source-property", collection, recordId, property, value: next }, undefined, (message) => { reason = message; });
      return accepted ? null : reason ?? "The change was not made.";
    },
    noun: "an artwork field",
  });
  const submitPixel = (operation: () => Promise<ApplyResult>): Promise<ApplyResult> => {
    const finish = submitted.current.begin();
    const queued = queue.current.then(async () => {
      try { return await operation(); }
      finally { finish(); }
    });
    queue.current = queued.then(() => undefined, () => undefined);
    return queued;
  };
  const save = async (): Promise<void> => {
    const blocked = doc.getSnapshot().pixelSaveBlocked;
    if (blocked !== null) { setMessage(blocked); return; }
    try {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) { setMessage(`Not saved: ${settled.message}`); return; }
      const result = await doc.save();
      setMessage(result.ok ? saveState.note("Artwork source saved.") : result.failure.message);
    } catch (error) { setMessage(problem(error)); }
  };
  const resolve = async (choice: "keep-local" | "reload"): Promise<void> => {
    setResolving(true);
    try {
      const result = await whileFieldsWait(pendingEdits, async () => {
        const answered = await doc.resolveConflict(choice);
        // Text typed against the version being replaced goes with it.
        if (answered.ok && choice === "reload") { discardDrafts(); properties.drop(); }
        return answered;
      });
      if (!result.ok) setMessage(result.message);
      else if (choice === "keep-local" && capabilities.has("conflictAutoSave")) await save();
      else setMessage(null);
    } catch (error) { setMessage(problem(error)); }
    finally { setResolving(false); }
  };
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const artwork = snapshot.artwork;
  const proposals = openProposals(snapshot.artwork, drafts);
  const proposalFrames = snapshot.artwork.frames.filter(({ id }) => proposals.includes(id)).map(({ name }) => name);
  /** The first other frame with a proposal, once the selected one has none: its Apply and Cancel show only while it is selected. */
  const unappliedElsewhere = proposals.includes(sharedFrameId) ? undefined
    : snapshot.artwork.frames.find(({ id }) => proposals.includes(id))?.id;
  const value = (key: string, actual: string | number): string => drafts[key] ?? String(actual);
  const structuredDraftValues = (targetFrameId: string) => {
    const recipeKey = draftKey("structured", targetFrameId, "recipe");
    const overridesKey = draftKey("structured", targetFrameId, "overrides");
    const hasRecipeDraft = drafts[recipeKey] !== undefined;
    const hasOverridesDraft = drafts[overridesKey] !== undefined;
    try {
      const frame = artwork.frames.find((candidate) => candidate.id === targetFrameId);
      if (frame === undefined) return null;
      const recipe = JSON.parse(drafts[recipeKey] ?? JSON.stringify(frame.recipe)) as ArtworkRecipeValue;
      const overrides = JSON.parse(drafts[overridesKey] ?? JSON.stringify(frame.overrides)) as ArtworkOverridesValue;
      if (!isFiniteJsonValue(recipe) || !isFiniteJsonValue(overrides)) return null;
      return { recipe, overrides, hasRecipeDraft, hasOverridesDraft, recipeKey, overridesKey };
    } catch { return null; }
  };
  const cancelRecipeDraft = (): void => {
    invalidateRecipePreview();
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[draftKey("structured", sharedFrameId, "recipe")];
      delete next[draftKey("structured", sharedFrameId, "overrides")];
      return next;
    });
    setMessage("Recipe and override draft cancelled. The accepted artwork preview is restored.");
  };
  const previewRecipeDraft = (): void => {
    const candidate = structuredDraftValues(sharedFrameId);
    const authoring = nativeArtworkPixelAuthoring;
    if (candidate === null || authoring === null) { setMessage("Enter valid recipe and override JSON for the selected frame first."); return; }
    invalidateRecipePreview();
    const request = recipePreviewRequest.current;
    const revision = snapshot.editRevision;
    const controller = new AbortController();
    recipePreviewAbort.current = controller;
    void authoring.previewDraft({
      revision,
      frameId: sharedFrameId,
      ...(candidate.hasRecipeDraft ? { recipe: candidate.recipe } : {}),
      ...(candidate.hasOverridesDraft ? { overrides: candidate.overrides } : {}),
    }, controller.signal)
      .then((result) => {
        if (request !== recipePreviewRequest.current || doc.getSnapshot().editRevision !== revision) return;
        if (!result.ok) { setRecipePreview(null); setMessage(`Recipe draft preview unavailable: ${result.message}`); return; }
        setRecipePreview({ frameId: sharedFrameId, revision, assetRevision, result });
        setMessage("Recipe and override draft previewed. The accepted working copy is unchanged.");
      })
      .catch((error: unknown) => {
        if (request === recipePreviewRequest.current && !controller.signal.aborted) setMessage(`Recipe draft preview failed: ${problem(error)}`);
      })
      .finally(() => {
        if (recipePreviewAbort.current === controller) recipePreviewAbort.current = null;
      });
  };
  const applyRecipeDraft = (): void => {
    const candidate = structuredDraftValues(sharedFrameId);
    if (candidate === null) {
      setMessage("Enter valid recipe and override JSON for the selected frame first.");
      return;
    }
    const recipeRevision = revisions.current[candidate.recipeKey] ?? 0;
    const overridesRevision = revisions.current[candidate.overridesKey] ?? 0;
    const request = recipePreviewRequest.current;
    const revision = snapshot.editRevision;
    const frameIdAtApply = sharedFrameId;
    const command: ArtworkSourceCommand = {
      type: "set-artwork-source-recipe-and-overrides",
      frameId: sharedFrameId,
      ...(candidate.hasRecipeDraft ? { recipe: candidate.recipe } : {}),
      ...(candidate.hasOverridesDraft ? { overrides: candidate.overrides } : {}),
    };
    void run(command, () => request === recipePreviewRequest.current && revision === doc.getSnapshot().editRevision
      && frameIdAtApply === sharedFrameRef.current).then((accepted) => {
      if (!accepted) return;
      invalidateRecipePreview();
      setDrafts((previous) => {
        const next = { ...previous };
        if (candidate.hasRecipeDraft && (revisions.current[candidate.recipeKey] ?? 0) === recipeRevision) delete next[candidate.recipeKey];
        if (candidate.hasOverridesDraft && (revisions.current[candidate.overridesKey] ?? 0) === overridesRevision) delete next[candidate.overridesKey];
        return next;
      });
      setMessage("Recipe and overrides applied as one undoable source edit.");
    });
  };
  /** Text still being typed goes in first; a value the source cannot store stops the action and says why. */
  const fieldsSettled = async (): Promise<boolean> => {
    const settled = await pendingEdits.settle("explicit");
    if (!settled.ok) setMessage(`Nothing was changed: ${settled.message}`);
    return settled.ok;
  };
  const selectedFrame = artwork.frames.find((candidate) => candidate.id === sharedFrameId);
  const canDuplicateFrame = !disabled && snapshot.pixelSaveBlocked === null && selectedFrame !== undefined
    && proposals.length === 0 && !submitted.current.busy() && !pendingEdits.busy();
  const duplicateFrame = async (): Promise<void> => {
    if (!canDuplicateFrame || selectedFrame === undefined || !await fieldsSettled()) return;
    const current = doc.getSnapshot().artwork;
    const source = current.frames.find((candidate) => candidate.id === selectedFrame.id);
    if (source === undefined) return;
    const names = new Set([...current.frames.map((frame) => frame.name), ...pendingFrameNames.current]);
    const base = `${source.name} copy`;
    let name = base;
    for (let ordinal = 2; names.has(name); ordinal += 1) name = `${base} ${ordinal}`;
    const ids = new Set([...current.frames.map((frame) => frame.id), ...current.retired.frames, ...pendingFrameIds.current]);
    let duplicateId: string;
    do { duplicateId = `frame-${globalThis.crypto.randomUUID()}`; } while (ids.has(duplicateId));
    pendingFrameIds.current.add(duplicateId);
    pendingFrameNames.current.add(name);
    try {
      if (await run({ type: "duplicate-artwork-source-frame", frameId: selectedFrame.id, duplicateId, name })) setFrameId(duplicateId);
    } finally {
      pendingFrameIds.current.delete(duplicateId);
      pendingFrameNames.current.delete(name);
    }
  };
  const geometryDraft = <T extends readonly number[]>(key: string, axes: readonly string[], actual: T): GeometryDraft<T> => {
    const hasDraft = axes.some((axis) => dirtyGeometryAxes.current.has(draftKey("geometry", key, axis)));
    const baseline = geometryBases.current[key];
    return {
      hasDraft, baseline: baseline?.value as T | undefined,
      value: (axis, accepted) => value(draftKey("geometry", key, axis), accepted),
      revision: (axis) => revisions.current[draftKey("geometry", key, axis)] ?? 0,
      setValue: (axis, nextValue) => {
        const fieldKey = draftKey("geometry", key, axis);
        if (!hasDraft) geometryBases.current[key] = { value: actual };
        dirtyGeometryAxes.current.add(fieldKey);
        revisions.current[fieldKey] = (revisions.current[fieldKey] ?? 0) + 1;
        setDrafts((previous) => ({ ...previous, [fieldKey]: nextValue }));
      },
      accepted: (submittedRevisions, acceptedGeometry) => {
        // A discard starts a new draft identity, even when its coordinates happen to match.
        if (baseline === undefined || geometryBases.current[key] !== baseline) return;
        baseline.value = acceptedGeometry;
        axes.forEach((axis, index) => {
          const fieldKey = draftKey("geometry", key, axis);
          if ((revisions.current[fieldKey] ?? 0) === submittedRevisions[index]) dirtyGeometryAxes.current.delete(fieldKey);
        });
        if (!axes.some((axis) => dirtyGeometryAxes.current.has(draftKey("geometry", key, axis)))) delete geometryBases.current[key];
        setDrafts((previous) => {
          const updated = { ...previous };
          axes.forEach((axis, index) => {
            const fieldKey = draftKey("geometry", key, axis);
            if ((revisions.current[fieldKey] ?? 0) === submittedRevisions[index]) delete updated[fieldKey];
          });
          return updated;
        });
      },
      discardDraft: () => {
        delete geometryBases.current[key];
        for (const axis of axes) dirtyGeometryAxes.current.delete(draftKey("geometry", key, axis));
        setDrafts((previous) => {
          const updated = { ...previous };
          for (const axis of axes) delete updated[draftKey("geometry", key, axis)];
          return updated;
        });
      },
    };
  };
  const regionRect = (frameId: string, regionId: string, rect: CropRect) => {
    const key = `${frameId}:${regionId}`;
    return <RegionCropEditor key={key} frameId={frameId} regionId={regionId} rect={rect} cropMode={activeMode === "regions"}
      canvas={artwork.canvas} disabled={disabled} {...geometryDraft(key, CROP_AXES, rect)} run={run} report={setMessage} />;
  };
  const field = (collection: ArtworkCollection, recordId: string, property: string, label: string, actual: string | number) =>
    properties.field(JSON.stringify([collection, recordId, property]), label, actual, disabled);
  const structuredField = (frameId: string, property: "recipe" | "overrides", label: string, actual: unknown) => {
    const key = draftKey("structured", frameId, property);
    return <label>
      {label} (JSON)
      <textarea rows={8} value={value(key, JSON.stringify(actual, null, 2))} disabled={disabled} spellcheck={false}
        {...heldText(drafts[key] !== undefined)}
        onInput={(event) => {
          invalidateRecipePreview();
          revisions.current[key] = (revisions.current[key] ?? 0) + 1;
          setDrafts((previous) => ({ ...previous, [key]: event.currentTarget.value }));
        }} />
    </label>;
  };
  const hasSelectedRecipeDraft = drafts[draftKey("structured", sharedFrameId, "recipe")] !== undefined
    || drafts[draftKey("structured", sharedFrameId, "overrides")] !== undefined;
  const recipeDraftValues = structuredDraftValues(sharedFrameId);
  const recipeDraftReady = hasSelectedRecipeDraft && recipeDraftValues !== null && !disabled && nativeArtworkPixelAuthoring !== null;
  const inspectCrop = (frameId: string, regionId: string): void => {
    const input = inspector.current?.querySelector<HTMLInputElement>(
      `[data-artwork-frame="${frameId}"][data-artwork-region="${regionId}"] input[name="x"]`,
    );
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const cropDraftRegions = new Set<string>();
  for (const frame of artwork.frames) for (const { region } of frame.regions) {
    if (CROP_AXES.some((axis) => dirtyGeometryAxes.current.has(draftKey("geometry", `${frame.id}:${region}`, axis)))) {
      cropDraftRegions.add(`${frame.id}:${region}`);
    }
  }
  const createRegion = async (frameId: string, rect: readonly [number, number, number, number]): Promise<{ readonly frameId: string; readonly regionId: string } | null> => {
    if (disabled) return null;
    const names = new Set([...artwork.regions.map((region) => region.name), ...pendingRegionNames.current]);
    let ordinal = 1;
    while (names.has(`Region ${ordinal}`)) ordinal += 1;
    const name = `Region ${ordinal}`;
    const reservedIds = new Set([...artwork.regions.map((region) => region.id), ...artwork.retired.regions, ...pendingRegionIds.current]);
    let regionId: string;
    do { regionId = `region-${globalThis.crypto.randomUUID()}`; } while (reservedIds.has(regionId));
    pendingRegionNames.current.add(name);
    pendingRegionIds.current.add(regionId);
    try {
      const accepted = await run({ type: "add-artwork-source-region", frameId, regionId, name, rect });
      return accepted ? { frameId, regionId } : null;
    } finally {
      pendingRegionNames.current.delete(name);
      pendingRegionIds.current.delete(regionId);
    }
  };
  const editRegion = (frameId: string, regionId: string, previousRect: readonly [number, number, number, number], rect: readonly [number, number, number, number]): void => {
    void run({ type: "set-artwork-source-region-rect", frameId, regionId, previousRect, rect });
  };
  const cancelNativeBrushAction = (): void => {
    const controller = nativeBrushAbort.current;
    if (controller === null) return;
    nativeBrushAbort.current = null;
    controller.abort();
  };
  useLayoutEffect(() => {
    if (nativeBrushSourceText.current !== snapshot.sourceText) {
      nativeBrushSourceText.current = snapshot.sourceText;
      if (nativeBrushCreatingRef.current) {
        setNativeBrushMessage("The artwork source changed. Brush creation was cancelled; wait for its checkpoint result before retrying.");
      }
    }
    return () => {
      nativeBrushAbort.current?.abort();
      nativeBrushAbort.current = null;
    };
  }, [snapshot.sourceText, nativeRegionBrushAuthoring]);
  useLayoutEffect(() => () => {
    nativeBrushViewAlive.current = false;
    nativeBrushRequestId.current += 1;
  }, []);
  const onNativeSelectionChange = useCallback((frameId: string, regionId: string | null) => {
    const previous = nativeSelection.current;
    if (previous.frameId === frameId && previous.regionId === regionId) return;
    nativeSelection.current = { frameId, regionId };
    if (nativeBrushAbort.current !== null) {
      cancelNativeBrushAction();
      setNativeBrushMessage(nativeBrushCreatingRef.current
        ? "Brush creation cancelled because the frame or region selection changed; wait for its checkpoint result."
        : "Brush selection cancelled because the frame or region selection changed.");
    }
  }, []);
  const nativeBrushEnabled = nativeRegionBrushAuthoring !== null && !disabled && !snapshot.dirty && !nativeBrushCreating
    && !submitted.current.busy() && !pendingEdits.busy() && !pendingEdits.holdsDraft()
    && proposals.length === 0 && pendingRegionNames.current.size === 0;
  const createNativeBrush = (frameId: string, regionId: string, fileName: string): void => {
    const authoring = nativeRegionBrushAuthoring;
    const selected = nativeSelection.current;
    if (authoring === null || !nativeBrushEnabled || selected.frameId !== frameId || selected.regionId !== regionId
      || cropDraftRegions.has(`${frameId}:${regionId}`)) {
      setNativeBrushMessage("Cannot create a brush while the source or selected crop has unapplied, pending, read-only, or conflicted edits.");
      return;
    }
    const expectedRevision = authoring.revision();
    const request = { frameId, regionId, fileName, expectedRevision };
    const controller = new AbortController();
    cancelNativeBrushAction();
    const requestId = ++nativeBrushRequestId.current;
    nativeBrushActionPending.current = true;
    nativeBrushAbort.current = controller;
    setNativeBrushPath(null);
    setNativeBrushCreating(true);
    setNativeBrushMessage("Creating native brush files…");
    void authoring.create(request, controller.signal).then((result) => {
      if (requestId !== nativeBrushRequestId.current) return;
      if (!result.ok) {
        setNativeBrushMessage(controller.signal.aborted
          ? `Creation was cancelled, but the host returned no checkpoint. File state may be uncertain; inspect the project before retrying. ${result.error.message}`
          : result.error.message);
        return;
      }
      const creation = result.value;
      const complete = creation.checkpoint.files.length > 0 && creation.checkpoint.uncovered.length === 0
        && creation.checkpoint.files.every((file) => file.status === "written");
      const fileReport = complete ? "" : [
        ...creation.checkpoint.files.map((file) => `${file.path}: ${file.status}${file.status === "writing" ? " (uncertain)" : file.status === "pending" ? " (unattempted)" : ""}${file.message === null ? "" : ` (${file.message})`}`),
        ...creation.checkpoint.uncovered.map((file) => `${file.path}: uncovered (${file.reason}, ${file.size} bytes)`),
      ].join("; ");
      setNativeBrushPath(complete ? creation.tilesetPath : null);
      setNativeBrushMessage(complete
        ? `${controller.signal.aborted ? "Cancellation was requested, but the creation result completed. " : ""}Created ${creation.width} × ${creation.height} native brush at ${creation.tilesetPath}. All ${creation.checkpoint.files.length} native files were written; original artwork is unchanged. Use on board selects the brush without painting.`
        : `${controller.signal.aborted ? "Cancellation was requested. " : ""}Brush creation is incomplete; it is not available for selection. Checkpoint file status: ${fileReport || "no files were written"}.`);
    }).catch((error: unknown) => {
      if (requestId === nativeBrushRequestId.current && nativeBrushViewAlive.current) {
        setNativeBrushMessage(controller.signal.aborted
          ? `Creation was cancelled, but no checkpoint was returned. File state may be uncertain; inspect the project before retrying. ${problem(error)}`
          : problem(error));
      }
    }).finally(() => {
      if (nativeBrushAbort.current === controller) nativeBrushAbort.current = null;
      if (requestId === nativeBrushRequestId.current) nativeBrushActionPending.current = false;
      if (requestId === nativeBrushRequestId.current && nativeBrushViewAlive.current) setNativeBrushCreating(false);
    });
  };
  const useNativeBrush = (): void => {
    const authoring = nativeRegionBrushAuthoring;
    const path = nativeBrushPath;
    if (authoring === null || path === null || !nativeBrushEnabled) return;
    const controller = new AbortController();
    cancelNativeBrushAction();
    const requestId = ++nativeBrushRequestId.current;
    nativeBrushActionPending.current = true;
    nativeBrushAbort.current = controller;
    void authoring.select(path, controller.signal).then((result) => {
      if (requestId !== nativeBrushRequestId.current) return;
      if (!result.ok) {
        if (!controller.signal.aborted) setNativeBrushMessage(result.error.message);
        return;
      }
      setNativeBrushMessage(`${path} selected in the shared project browser. No scene cells were stamped.`);
    }).catch((error: unknown) => {
      if (requestId === nativeBrushRequestId.current && !controller.signal.aborted) setNativeBrushMessage(problem(error));
    }).finally(() => {
      if (nativeBrushAbort.current === controller) nativeBrushAbort.current = null;
      if (requestId === nativeBrushRequestId.current) nativeBrushActionPending.current = false;
    });
  };
  const nativeBrushRail = nativeRegionBrushAuthoring === null ? undefined : {
    enabled: nativeBrushEnabled,
    fileName: nativeBrushFileName,
    createdPath: nativeBrushPath,
    creating: nativeBrushCreating,
    message: nativeBrushMessage,
    onFileNameChange: (value: string) => setNativeBrushFileName(value),
    onCreate: createNativeBrush,
    onUse: useNativeBrush,
  };
  const commands = useEditorCommands(ARTWORK_SOURCE_COMMANDS, {
    canSave: !snapshot.saving && snapshot.readOnly === null && snapshot.pixelSaveBlocked === null && proposals.length === 0,
    canDuplicateFrame,
    canUpgradePre2: !disabled && snapshot.pixelSaveBlocked === null && /pre\.1(?:\+|$)/.test(artwork.version ?? "")
      && proposals.length === 0 && !submitted.current.busy() && !pendingEdits.busy(),
    canAnswerConflict: snapshot.conflict !== null && !resolving && snapshot.readOnly === null,
    canReload: reloadReason({ conflict: snapshot.conflict, busy: resolving, canReload: capabilities.has("conflictReload") }),
    canPreviewRecipeDraft: recipeDraftReady,
    canApplyRecipeDraft: recipeDraftReady,
    canCancelRecipeDraft: hasSelectedRecipeDraft,
    canShowUnapplied: unappliedElsewhere !== undefined,
    showUnapplied: () => { if (unappliedElsewhere !== undefined) selectFrame(unappliedElsewhere); },
    save: () => { void save(); },
    duplicateFrame: () => { void duplicateFrame(); },
    upgradePre2: () => { void fieldsSettled().then((settled) => settled && run({ type: "upgrade-artwork-source-pre2" })).then((accepted) => {
      if (accepted) setMessage("Artwork source upgraded to pre.2. Existing recipe output is unchanged.");
    }); },
    keepMine: () => { void resolve("keep-local"); },
    useDisk: () => { void resolve("reload"); },
    previewRecipeDraft,
    applyRecipeDraft,
    cancelRecipeDraft,
  });
  return <CommandScope commands={commands} as="main" class="tkr-artwork-source-editor" aria-label="Native artwork source">
    <header>
      <h1>Native artwork source</h1>
      <CommandButton command="artworkSource.save" data-editor-save="true">Save</CommandButton>
      <p>Contract: artwork-source · version: {artwork.version ?? "1.0.0-pre.1"}</p>
      {/pre\.1(?:\+|$)/.test(artwork.version ?? "") && <CommandButton command="artworkSource.upgradePre2">Upgrade to pre.2</CommandButton>}
      <p>{nativeArtworkPixelAuthoring === null ? "Named regions can be edited in this host; native pixel authoring is unavailable." : "Pixels are edited directly; named regions remain a separate crop-and-geometry mode."}</p>
      {snapshot.pixelSaveBlocked !== null && <p role="status">{snapshot.pixelSaveBlocked}</p>}
    </header>
    <CommandScope commands={modeCommands} class="tkr-artwork-source-modes" aria-label="Artwork editing mode">
      <CommandButton command="artworkSource.pixelsMode" aria-pressed={activeMode === "pixels"} />
      <CommandButton command="artworkSource.regionsMode" aria-pressed={activeMode === "regions"} />
      <span>Crop handles are only active in Named regions mode.</span>
    </CommandScope>
    {snapshot.readOnly !== null && <p role="status">Read only: {snapshot.readOnly.message}</p>}
    {snapshot.conflict !== null && <section role="alert">
      <p>{snapshot.conflict.message} Nothing was saved.</p>
      <CommandButton command="artworkSource.keepMine">{capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}</CommandButton>
      {capabilities.has("conflictReload") && snapshot.conflict.externalTitle !== null && <CommandButton command="artworkSource.useDisk">Use the version on disk</CommandButton>}
    </section>}
    {proposals.length > 0 && <p role="status">A crop, canvas or recipe change is not applied yet{proposalFrames.length === 0 ? "" : ` (${proposalFrames.join(", ")})`}. Apply or discard it before saving.</p>}
    {unappliedElsewhere !== undefined && <CommandButton command="artworkSource.showUnapplied" />}
    <ArtworkRegionMap artwork={artwork} preview={loadPreview} frameId={sharedFrameId} onFrameChange={selectFrame} inspectEnabled={!disabled} mutationsEnabled={!disabled}
      cropDraftRegions={cropDraftRegions} regionMapVisible={activeMode === "regions"} {...(nativeBrushRail === undefined ? {} : { nativeBrushRail })} onSelectionChange={onNativeSelectionChange}
      onInspect={inspectCrop} onCreateRegion={createRegion} onEditRegion={editRegion}>
    {nativeArtworkPixelAuthoring !== null && <ArtworkPixelEditor artwork={artwork} frameId={sharedFrameId} onFrameChange={selectFrame} revision={snapshot.editRevision} assetRevision={assetRevision}
      disabled={disabled || (recipePreview?.frameId === sharedFrameId && recipePreview.revision === snapshot.editRevision
        && recipePreview.assetRevision === assetRevision)}
      recipePreview={recipePreview} visible={activeMode === "pixels"} authoring={nativeArtworkPixelAuthoring} submit={(operation, _label) => submitPixel(operation)}
      onAccepted={(editId, label) => onEdited({ document: doc.identity.key, editId, label })} onMessage={setMessage} />}
    <aside class="tkr-artwork-source-inspector" aria-label="Source inspector" ref={inspector} {...properties.events}>
    <h2>Source inspector</h2>
    <CanvasGrowthEditor canvas={artwork.canvas} disabled={disabled}
      {...geometryDraft("@canvas", CANVAS_AXES, artwork.canvas)} run={run} report={setMessage} />
    <section aria-label="Artwork layers"><h2>Layers ({artwork.layers.length})</h2><ol>{artwork.layers.map((layer) => <li key={layer.id}>
      <fieldset><legend>{layer.name} ({layer.id})</legend>
        {field("layers", layer.id, "name", "Name", layer.name)}
        {field("layers", layer.id, "opacity", "Opacity", layer.opacity)}
        <p>Visible: {layer.visible ? "yes" : "no"} · cels retain their native payload references.</p>
      </fieldset>
    </li>)}</ol></section>
    <section aria-label="Artwork regions"><h2>Regions ({artwork.regions.length})</h2><ol>{artwork.regions.map((region) => <li key={region.id}>
      <fieldset><legend>{region.name} ({region.id})</legend>{field("regions", region.id, "name", "Name", region.name)}</fieldset>
    </li>)}</ol></section>
    <section aria-label="Artwork frames"><h2>Frames ({artwork.frames.length})</h2>
      <CommandButton command="artworkSource.duplicateFrame">Duplicate frame</CommandButton>
      <ol>{artwork.frames.map((frame) => <li key={frame.id}>
      <fieldset><legend>{frame.name} ({frame.id})</legend>
        {field("frames", frame.id, "name", "Name", frame.name)}
        {field("frames", frame.id, "durationMs", "Duration (ms)", frame.durationMs)}
        {recipeEditingAvailable && structuredField(frame.id, "recipe", "Reusable recipe", frame.recipe)}
        {recipeEditingAvailable && structuredField(frame.id, "overrides", "Local overrides", frame.overrides)}
        {recipeEditingAvailable && frame.id === sharedFrameId && <div>
          <CommandButton command="artworkSource.previewRecipeDraft">Preview recipe draft</CommandButton>
          <CommandButton command="artworkSource.applyRecipeDraft">Apply recipe draft</CommandButton>
          <CommandButton command="artworkSource.cancelRecipeDraft">Cancel recipe draft</CommandButton>
        </div>}
        {frame.regions.map(({ region, rect }) => regionRect(frame.id, region, rect))}
        <p>{frame.cels.length} cel(s), {frame.regions.length} region rectangle(s), {frame.recipe?.inputs.length ?? 0} recipe input(s), {frame.overrides.length} override(s).</p>
      </fieldset>
    </li>)}</ol></section>
    </aside>
    </ArtworkRegionMap>
    {message !== null && <p role="status">{message}</p>}
  </CommandScope>;
}
