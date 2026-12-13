import { createEditTracker, defineCommands, previewArtworkSource, setArtworkSourceFrameRecipe, type ApplyResult, type ArtworkPixelAuthoring, type ArtworkSourceCommand, type ArtworkSourceSnapshot, type PendingEdits } from "@tk-reawakened/editor-model";
import { platformError, type Capability, type DocumentEdited, type FileSystemService, type ReadSignal } from "@tk-reawakened/platform-services";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { ArtworkPixelEditor } from "./artwork-pixel-editor.tsx";
import { ArtworkRegionMap } from "./artwork-region-map.tsx";
import type { ViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { AssetRefreshContext } from "./asset-refresh.ts";
import type { NativeRegionBrushAuthoring } from "./native-region-brush-port.ts";

export type ArtworkSourceViewDocument = ViewDocument<ArtworkSourceSnapshot, ArtworkSourceCommand>;
interface FieldApplyCommandContext {
  readonly enabled: boolean;
  apply(): void;
}

const FIELD_APPLY_COMMANDS = defineCommands<FieldApplyCommandContext>([
  { id: "artworkSource.applyField", label: "Apply", description: "Apply the text typed in this field to the artwork source as one undoable edit. A refused edit keeps the text.", category: "Edit",
    run: (context) => context.apply() },
]);

interface ArtworkSourceCommandContext {
  readonly canSave: boolean;
  readonly canDuplicateFrame: boolean;
  readonly canUpgradeToPre2: boolean;
  readonly canAnswerConflict: boolean;
  readonly canReload: boolean;
  readonly hasDrafts: boolean;
  save(): void;
  duplicateFrame(): void;
  upgradeToPre2(): void;
  keepMine(): void;
  useDisk(): void;
  discard(): void;
}

const ARTWORK_SOURCE_COMMANDS = defineCommands<ArtworkSourceCommandContext>([
  { id: "artworkSource.save", label: "Save", description: "Write this artwork source as it is now. Unapplied field text must be applied or discarded first.", category: "File",
    enabled: (context) => context.canSave || "There is nothing new to save, unapplied text must be applied or discarded, or the file is read only.", run: (context) => context.save() },
  { id: "artworkSource.duplicateFrame", label: "Duplicate frame", description: "Make a separate frame you can edit without changing the original. The copy gets a fresh ID and retains its cels, crops, recipe and overrides.", category: "Edit",
    enabled: (context) => context.canDuplicateFrame || "Apply or discard field drafts and finish pending edits before duplicating; unsaved pixel edits cannot be copied.", run: (context) => context.duplicateFrame() },
  { id: "artworkSource.upgradeToPre2", label: "Upgrade to pre.2", description: "Explicitly upgrade this source to pre.2, adding unchanged transforms and no recolour to its existing recipe inputs as one undoable edit.", category: "Edit",
    enabled: (context) => context.canUpgradeToPre2 || "Apply or discard drafts first; only a writable pre.1 source can be upgraded.", run: (context) => context.upgradeToPre2() },
  { id: "artworkSource.keepMine", label: "Keep my version", description: "Answer the disk conflict with the artwork in this editor. The version on disk is not read.", category: "File",
    enabled: (context) => context.canAnswerConflict || "There is no conflict to answer now.", run: (context) => context.keepMine() },
  { id: "artworkSource.useDisk", label: "Use the version on disk", description: "Replace the artwork in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canReload || "This host cannot safely reload the file in place.", run: (context) => context.useDisk() },
  { id: "artworkSource.discardDrafts", label: "Discard unapplied changes", description: "Throw away field text and crop or recipe edits that have not been applied. The artwork source is not changed.", category: "Edit",
    enabled: (context) => context.hasDrafts || "There are no unapplied changes.", run: (context) => context.discard() },
]);

interface ArtworkRecipeCommandContext {
  readonly canPreview: boolean;
  readonly canApply: boolean;
  preview(): void;
  apply(): void;
}
const ARTWORK_RECIPE_COMMANDS = defineCommands<ArtworkRecipeCommandContext>([
  { id: "artworkSource.previewRecipeDraft", label: "Preview recipe draft", description: "Compose the selected frame from this draft's pieces, transforms, recolours and local overrides. Preview does not edit or save the source.", category: "Edit",
    enabled: (context) => context.canPreview || "Enter a valid pre.2 recipe draft, resolve stale edits and use a host that can read its artwork inputs.", run: (context) => context.preview() },
  { id: "artworkSource.applyRecipeDraft", label: "Apply recipe and overrides", description: "Apply the selected frame's ordered recipe and local overrides as one undoable source edit.", category: "Edit",
    enabled: (context) => context.canApply || "Enter a valid pre.2 recipe draft and resolve stale edits before applying.", run: (context) => context.apply() },
]);

/** One text field's Apply control, drawn from its own command so the field holds no action of its own (ADR 0038). */
function FieldApplyButton({ disabled, apply }: { readonly disabled: boolean; readonly apply: () => void }) {
  const commands = useEditorCommands(FIELD_APPLY_COMMANDS, { enabled: !disabled, apply });
  return <CommandScope commands={commands} as="span"><CommandButton command="artworkSource.applyField">Apply</CommandButton></CommandScope>;
}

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
type Drafts = Readonly<Record<string, string>>;
type RecipeDraftValue = {
  readonly recipe: ArtworkSourceSnapshot["artwork"]["frames"][number]["recipe"];
  readonly overrides: ArtworkSourceSnapshot["artwork"]["frames"][number]["overrides"];
};
const recipeDraftKey = (frameId: string): string => draftKey("recipes", frameId, "json");
function parseRecipeDraft(text: string): RecipeDraftValue | null {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, "recipe") || !Array.isArray(record.overrides)) return null;
  if (record.recipe !== null && (typeof record.recipe !== "object" || Array.isArray(record.recipe))) return null;
  return { recipe: record.recipe as RecipeDraftValue["recipe"], overrides: record.overrides as RecipeDraftValue["overrides"] };
}
const draftKey = (namespace: string, recordId: string, property: string): string => JSON.stringify([namespace, recordId, property]);
const problem = (error: unknown): string => error instanceof Error ? error.message : String(error);
const UNAVAILABLE_PREVIEW_STORAGE: Pick<FileSystemService, "listProject" | "readProjectBounded"> = {
  listProject: async () => platformError("unavailable", "This host cannot safely stream artwork dependencies. Source editing and the geometry map remain available."),
  readProjectBounded: async () => platformError("unavailable", "This host cannot safely stream artwork dependencies. Source editing and the geometry map remain available."),
};

interface RegionCropContext {
  readonly enabled: boolean;
  readonly cropMode: boolean;
  readonly stale: boolean;
  readonly apply: () => void;
  readonly discard: () => void;
}
const REGION_CROP_COMMANDS = defineCommands<RegionCropContext>([
  { id: "artworkSource.applyRegionCrop", label: "Apply artwork region crop", description: "Save the edited bounds of this frame's existing artwork region.", category: "Edit",
    enabled: (context) => !context.cropMode ? "Switch to Named regions to edit crop geometry" : context.enabled || "The artwork source cannot be edited now", run: (context) => context.apply() },
  { id: "artworkSource.discardStaleRegionCrop", label: "Discard stale artwork region crop", description: "Discard this frame's stale unapplied crop drafts.", category: "Edit",
    enabled: (context) => context.stale || "There is no stale artwork crop draft to discard", run: (context) => context.discard() },
]);

type CropRect = readonly [number, number, number, number];
type CanvasSize = ArtworkSourceSnapshot["artwork"]["canvas"];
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
  const commands = useEditorCommands(REGION_CROP_COMMANDS, { enabled: !disabled, cropMode, stale, apply, discard: () => {
    discardDraft();
    report(`The ${regionId} crop draft was discarded.`);
  } });
  return <CommandScope as="fieldset" data-tkr-editor="Artwork region" data-artwork-frame={frameId} data-artwork-region={regionId} commands={commands}>
    <legend>{regionId} crop</legend>
    {axes.map((axis, index) => <label key={axis}>
      {axis}{" "}<input type="number" name={axis.toLowerCase()} min={axis === "Width" || axis === "Height" ? 1 : 0}
        max={canvas[axis === "X" || axis === "Width" ? 0 : 1]}
        value={value(axis, rect[index]!)} disabled={disabled} onInput={(event) => setValue(axis, event.currentTarget.value)} />
    </label>)}
    <CommandButton command="artworkSource.applyRegionCrop">Apply crop</CommandButton>
    {stale && <p role="status">This crop changed elsewhere. Your draft is preserved; discard it explicitly before re-entering the crop.</p>}
    {stale && <CommandButton command="artworkSource.discardStaleRegionCrop">Discard stale crop draft</CommandButton>}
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
        min={canvas[index]!} max={8192} value={value(axis, canvas[index]!)} disabled={disabled}
        onInput={(event) => setValue(axis, event.currentTarget.value)} />
    </label>)}
    <p>Add space at the right and bottom. Existing artwork and named crops keep their positions and sizes.</p>
    <CommandButton command="artworkSource.growCanvas">Grow canvas</CommandButton>
    {hasDraft && <CommandButton command="artworkSource.discardCanvasGrowth">Discard canvas changes</CommandButton>}
    {stale && <p role="status">The canvas changed elsewhere. Your draft is preserved; discard it before re-entering the dimensions.</p>}
  </CommandScope>;
}

/** Edits approved artwork-source fields through the shared document lifecycle and projects native pixels in the browser host. */
export function ArtworkSourceView({ doc, capabilities, pendingEdits, onEdited, previewStorage, nativeRegionBrushAuthoring, nativeArtworkPixelAuthoring }: ArtworkSourceViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const assetRevision = useContext(AssetRefreshContext);
  const [recipePreviewText, setRecipePreviewText] = useState<string | null>(null);
  const recipeBaselines = useRef<Record<string, RecipeDraftValue>>({});
  useEffect(() => { setRecipePreviewText(null); }, [snapshot.editRevision]);
  const loadPreview = useMemo(() => (frameId: string, signal: ReadSignal) => {
    if (recipePreviewText !== null) {
      if (nativeArtworkPixelAuthoring !== null) return nativeArtworkPixelAuthoring.preview({
        revision: snapshot.editRevision, frameId, layerId: null, projection: "composite", sourceText: recipePreviewText,
      }, signal);
      return previewArtworkSource({
        projectId: doc.identity.projectId, sourcePath: doc.identity.path, sourceText: recipePreviewText,
        frameId, fs: previewStorage ?? UNAVAILABLE_PREVIEW_STORAGE, signal,
      });
    }
    return nativeArtworkPixelAuthoring !== null
      ? nativeArtworkPixelAuthoring.preview({ revision: snapshot.editRevision, frameId, layerId: null, projection: "composite" }, signal)
      : previewArtworkSource({
        projectId: doc.identity.projectId, sourcePath: doc.identity.path, sourceText: snapshot.sourceText,
        frameId, fs: previewStorage ?? UNAVAILABLE_PREVIEW_STORAGE, signal,
      });
  }, [doc.identity.projectId, doc.identity.path, snapshot.sourceText, snapshot.editRevision, previewStorage, nativeArtworkPixelAuthoring, assetRevision, recipePreviewText]);
  const submitted = useRef(createEditTracker());
  const queue = useRef(Promise.resolve());
  useLayoutEffect(() => () => {
    if (nativeArtworkPixelAuthoring === null) return;
    const pending = queue.current;
    void pending.then(() => nativeArtworkPixelAuthoring.dispose(), () => nativeArtworkPixelAuthoring.dispose());
  }, [nativeArtworkPixelAuthoring]);
  const pendingRegionNames = useRef(new Set<string>());
  const pendingRegionIds = useRef(new Set<string>());
  const revisions = useRef<Record<string, number>>({});
  const [drafts, setDrafts] = useState<Drafts>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const geometryBases = useRef<Record<string, { value: readonly number[] }>>({});
  const dirtyGeometryAxes = useRef(new Set<string>());
  const [message, setMessage] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  // A host without a pixel port has no canvas to edit, so it shows the crop tools it can offer (see activeMode).
  const [mode, setMode] = useState<ArtworkMode>("pixels");
  // Pixels and Named regions are two views of one frame, so the selection lives here and both children follow it.
  const [frameId, setFrameId] = useState(snapshot.artwork.frames[0]?.id ?? "");
  const sharedFrameId = snapshot.artwork.frames.some((candidate) => candidate.id === frameId) ? frameId : snapshot.artwork.frames[0]?.id ?? "";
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
    setDrafts({});
    geometryBases.current = {};
    dirtyGeometryAxes.current.clear();
    recipeBaselines.current = {};
    setRecipePreviewText(null);
  };
  useLayoutEffect(() => pendingEdits.register({
    busy: () => submitted.current.busy(),
    holdsDraft: () => Object.keys(draftsRef.current).length > 0,
    refusal: (reason) => (reason === "explicit" || reason === "guard" || reason === "package-preflight")
      && Object.keys(draftsRef.current).length > 0
      ? "Apply or discard the unapplied artwork fields before saving or packaging."
      : null,
    idle: async (reason) => {
      await submitted.current.idle(reason);
      if (reason === "revert") discardDrafts();
    },
  }), [pendingEdits]);
  const run = (command: ArtworkSourceCommand): Promise<boolean> => {
    const finish = submitted.current.begin();
    const operation = queue.current.then(async () => {
      try {
        const result = await doc.apply(command);
        if (!result.ok) { setMessage(result.rejection.message); return false; }
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Edit artwork source" });
        setMessage(null);
        return true;
      } catch (error) { setMessage(problem(error)); return false; }
      finally { finish(); }
    });
    queue.current = operation.then(() => undefined);
    return operation;
  };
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
    if (snapshot.pixelSaveBlocked !== null) { setMessage(snapshot.pixelSaveBlocked); return; }
    try {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) { setMessage(settled.message); return; }
      const result = await doc.save();
      setMessage(result.ok ? "Artwork source saved." : result.failure.message);
    } catch (error) { setMessage(problem(error)); }
  };
  const resolve = async (choice: "keep-local" | "reload"): Promise<void> => {
    setResolving(true);
    try {
      const result = await doc.resolveConflict(choice);
      if (!result.ok) setMessage(result.message);
      else if (choice === "keep-local" && capabilities.has("conflictAutoSave")) {
        const saved = await doc.save();
        setMessage(saved.ok ? "Artwork source saved." : saved.failure.message);
      } else {
        if (choice === "reload") discardDrafts();
        setMessage(null);
      }
    } catch (error) { setMessage(problem(error)); }
    finally { setResolving(false); }
  };
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const artwork = snapshot.artwork;
  const value = (key: string, actual: string | number): string => drafts[key] ?? String(actual);
  const selectedFrame = artwork.frames.find((candidate) => candidate.id === sharedFrameId);
  const canUpgradeToPre2 = !disabled && snapshot.artwork.version?.startsWith("1.0.0-pre.1") === true
    && Object.keys(drafts).length === 0 && !submitted.current.busy() && !pendingEdits.busy();
  const upgradeToPre2 = (): void => {
    if (canUpgradeToPre2) void run({ type: "upgrade-artwork-source-pre2" });
  };
  const setRecipeDraft = (frame: ArtworkSourceSnapshot["artwork"]["frames"][number], text: string): void => {
    const key = recipeDraftKey(frame.id);
    if (recipeBaselines.current[key] === undefined) recipeBaselines.current[key] = { recipe: frame.recipe, overrides: frame.overrides };
    setDrafts((previous) => ({ ...previous, [key]: text }));
    setRecipePreviewText(null);
  };
  const canDuplicateFrame = !disabled && snapshot.pixelSaveBlocked === null && selectedFrame !== undefined
    && Object.keys(drafts).length === 0 && !submitted.current.busy() && !pendingEdits.busy() && !pendingEdits.holdsDraft();
  const duplicateFrame = async (): Promise<void> => {
    if (!canDuplicateFrame || selectedFrame === undefined) return;
    const names = new Set([...artwork.frames.map((frame) => frame.name), ...pendingFrameNames.current]);
    const base = `${selectedFrame.name} copy`;
    let name = base;
    for (let ordinal = 2; names.has(name); ordinal += 1) name = `${base} ${ordinal}`;
    const ids = new Set([...artwork.frames.map((frame) => frame.id), ...artwork.retired.frames, ...pendingFrameIds.current]);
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
  const field = (collection: "layers" | "regions" | "frames", recordId: string, property: string, label: string, actual: string | number) => {
    const key = draftKey(collection, recordId, property);
    return <label>
      {label}{" "}<input type="text" value={value(key, actual)} disabled={disabled} onInput={(event) => {
        revisions.current[key] = (revisions.current[key] ?? 0) + 1;
        const text = event.currentTarget.value;
        setDrafts((previous) => ({ ...previous, [key]: text }));
      }} />{" "}
      <FieldApplyButton disabled={disabled} apply={() => {
        const revision = revisions.current[key] ?? 0;
        const raw = value(key, actual);
        if (typeof actual === "number" && (raw.trim() === "" || !Number.isInteger(Number(raw)))) { setMessage(`${label} must be a whole number.`); return; }
        const command: ArtworkSourceCommand = {
          type: "set-artwork-source-property", collection, recordId, property,
          value: typeof actual === "number" ? Number(raw) : raw,
        };
        void run(command).then((accepted) => {
          if (accepted && (revisions.current[key] ?? 0) === revision) setDrafts((previous) => { const next = { ...previous }; delete next[key]; return next; });
        });
      }} />
    </label>;
  };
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
    && Object.keys(drafts).length === 0 && pendingRegionNames.current.size === 0;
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
  const selectedRecipeKey = selectedFrame === undefined ? "" : recipeDraftKey(selectedFrame.id);
  const selectedRecipeText = selectedRecipeKey === "" ? undefined : drafts[selectedRecipeKey];
  const selectedRecipeValue = selectedRecipeText === undefined ? null : parseRecipeDraft(selectedRecipeText);
  const selectedRecipeBaseline = selectedFrame === undefined ? undefined : recipeBaselines.current[selectedRecipeKey];
  const selectedRecipeCurrent = selectedFrame === undefined ? null : { recipe: selectedFrame.recipe, overrides: selectedFrame.overrides };
  const selectedRecipeStale = selectedRecipeBaseline !== undefined && selectedRecipeCurrent !== null
    && JSON.stringify(selectedRecipeBaseline) !== JSON.stringify(selectedRecipeCurrent);
  const onlyRecipeDraft = selectedRecipeKey !== "" && Object.keys(drafts).every((key) => key === selectedRecipeKey);
  const recipeIsPre2 = snapshot.artwork.version?.startsWith("1.0.0-pre.2") === true;
  const recipeChanged = selectedRecipeValue !== null && selectedRecipeCurrent !== null
    && JSON.stringify(selectedRecipeValue) !== JSON.stringify(selectedRecipeCurrent);
  const canApplyRecipe = !disabled && recipeIsPre2 && selectedRecipeText !== undefined && selectedRecipeValue !== null
    && recipeChanged && !selectedRecipeStale && onlyRecipeDraft && snapshot.pixelSaveBlocked === null
    && !submitted.current.busy() && !pendingEdits.busy();
  const canPreviewRecipe = canApplyRecipe && previewStorage !== null;
  const previewRecipeDraft = (): void => {
    if (!canPreviewRecipe || selectedFrame === undefined || selectedRecipeValue === null || selectedRecipeCurrent === null) return;
    const baseline = selectedRecipeBaseline ?? selectedRecipeCurrent;
    if (JSON.stringify(baseline) !== JSON.stringify(selectedRecipeCurrent)) { setMessage("The recipe or local overrides changed. Discard the stale draft and re-enter it against the current frame."); return; }
    const result = setArtworkSourceFrameRecipe(snapshot.sourceText, selectedFrame.id, selectedRecipeValue.recipe, selectedRecipeValue.overrides);
    if (!result.ok) { setMessage(result.problems.map((entry) => entry.message).join("; ")); return; }
    setRecipePreviewText(result.text);
    setMessage("Recipe preview ready. The artwork source has not been edited or saved.");
  };
  const applyRecipeDraft = (): void => {
    if (!canApplyRecipe || selectedFrame === undefined || selectedRecipeValue === null || selectedRecipeCurrent === null) return;
    const baseline = selectedRecipeBaseline ?? selectedRecipeCurrent;
    if (JSON.stringify(baseline) !== JSON.stringify(selectedRecipeCurrent)) { setMessage("The recipe or local overrides changed. Discard the stale draft and re-enter it against the current frame."); return; }
    const result = setArtworkSourceFrameRecipe(snapshot.sourceText, selectedFrame.id, selectedRecipeValue.recipe, selectedRecipeValue.overrides);
    if (!result.ok) { setMessage(result.problems.map((entry) => entry.message).join("; ")); return; }
    void run({
      type: "set-artwork-source-frame-recipe",
      frameId: selectedFrame.id,
      previousRecipe: baseline.recipe,
      previousOverrides: baseline.overrides,
      recipe: selectedRecipeValue.recipe,
      overrides: selectedRecipeValue.overrides,
    }).then((accepted) => {
      if (!accepted) return;
      delete recipeBaselines.current[selectedRecipeKey];
      setDrafts((previous) => { const next = { ...previous }; delete next[selectedRecipeKey]; return next; });
      setRecipePreviewText(null);
    });
  };
  const recipeCommands = useEditorCommands(ARTWORK_RECIPE_COMMANDS, {
    canPreview: canPreviewRecipe, canApply: canApplyRecipe, preview: previewRecipeDraft, apply: applyRecipeDraft,
  });
  const commands = useEditorCommands(ARTWORK_SOURCE_COMMANDS, {
    canSave: !snapshot.saving && snapshot.readOnly === null && snapshot.pixelSaveBlocked === null && Object.keys(drafts).length === 0,
    canDuplicateFrame,
    canUpgradeToPre2,
    canAnswerConflict: snapshot.conflict !== null && !resolving && snapshot.readOnly === null,
    canReload: snapshot.conflict !== null && !resolving && capabilities.has("conflictReload") && snapshot.conflict.externalTitle !== null,
    hasDrafts: Object.keys(drafts).length > 0,
    save: () => { void save(); },
    duplicateFrame: () => { void duplicateFrame(); },
    upgradeToPre2,
    keepMine: () => { void resolve("keep-local"); },
    useDisk: () => { void resolve("reload"); },
    discard: discardDrafts,
  });
  return <CommandScope commands={commands} as="main" class="tkr-artwork-source-editor" aria-label="Native artwork source">
    <header>
      <h1>Native artwork source</h1>
      <CommandButton command="artworkSource.save" data-editor-save="true">Save</CommandButton>
      {snapshot.artwork.version?.startsWith("1.0.0-pre.1") && <CommandButton command="artworkSource.upgradeToPre2">Upgrade to pre.2</CommandButton>}
      <p>Contract: artwork-source · version: {snapshot.artwork.version ?? "1.0.0-pre.1"}</p>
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
    {Object.keys(drafts).length > 0 && <p role="status">Unapplied field changes will not be saved. <CommandButton command="artworkSource.discardDrafts">Discard unapplied changes</CommandButton></p>}
    <ArtworkRegionMap artwork={artwork} preview={loadPreview} frameId={sharedFrameId} onFrameChange={setFrameId} inspectEnabled={!disabled} mutationsEnabled={!disabled}
      cropDraftRegions={cropDraftRegions} regionMapVisible={activeMode === "regions"} {...(nativeBrushRail === undefined ? {} : { nativeBrushRail })} onSelectionChange={onNativeSelectionChange}
      onInspect={inspectCrop} onCreateRegion={createRegion} onEditRegion={editRegion}>
    {nativeArtworkPixelAuthoring !== null && <ArtworkPixelEditor artwork={artwork} frameId={sharedFrameId} onFrameChange={setFrameId} revision={snapshot.editRevision} disabled={disabled}
      visible={activeMode === "pixels"} authoring={nativeArtworkPixelAuthoring} submit={(operation, _label) => submitPixel(operation)}
      onAccepted={(editId, label) => onEdited({ document: doc.identity.key, editId, label })} onMessage={setMessage} />}
    <aside class="tkr-artwork-source-inspector" aria-label="Source inspector" ref={inspector}>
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
        {frame.regions.map(({ region, rect }) => regionRect(frame.id, region, rect))}
        <p>{frame.cels.length} cel(s), {frame.regions.length} region rectangle(s), {frame.recipe?.inputs.length ?? 0} recipe input(s), {frame.overrides.length} override(s).</p>
        {frame.id === sharedFrameId && <CommandScope commands={recipeCommands} as="fieldset" aria-label={`Recipe editor for ${frame.name}`}>
          <legend>Reusable recipe and local overrides</legend>
          <p>Set the ordered pieces, crop rectangles, signed offsets, flips, quarter-turns, exact RGB recolours and local variant overrides as JSON. Preview composes without changing the source; Apply is undoable.</p>
          <label>
            Recipe and overrides JSON{" "}
            <textarea aria-label={`Recipe and overrides for ${frame.name}`} spellcheck={false} disabled={disabled || !recipeIsPre2}
              value={drafts[recipeDraftKey(frame.id)] ?? JSON.stringify({ recipe: frame.recipe, overrides: frame.overrides }, null, 2)}
              onInput={(event) => setRecipeDraft(frame, event.currentTarget.value)} />
          </label>
          {recipeIsPre2 && <>
            <CommandButton command="artworkSource.previewRecipeDraft">Preview recipe draft</CommandButton>
            <CommandButton command="artworkSource.applyRecipeDraft">Apply recipe and overrides</CommandButton>
          </>}
          {selectedRecipeStale && <p role="status">The recipe or overrides changed after this draft began. Discard the draft and re-enter it against the current frame.</p>}
        </CommandScope>}
      </fieldset>
    </li>)}</ol></section>
    </aside>
    </ArtworkRegionMap>
    {message !== null && <p role="status">{message}</p>}
  </CommandScope>;
}
