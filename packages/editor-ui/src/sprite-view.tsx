import { useSaveState } from "./save-state.ts";
import { SPRITE_APPEARANCE_COMMANDS, SPRITE_POINT_COMMANDS, SPRITE_STANCE_COMMANDS, createEditTracker, createPendingEdits, kindForPath, classifyImageReference, defaultSpriteStance, planSpriteWalkAssignment, projectLayoutForDocumentPath, referencePath, reservedFolder, spriteAnimationCanvasPreview, spriteAnimationPreview, spriteAnimationSource, spriteBasesFromFile, spriteCustomSupported, spriteGifPreview, spritePicturePreview, spriteStanceEntry, spriteStanceGroup, spriteStanceGroups, spriteTileBitmapPreviewFromAssets, spriteTileFrameFromReference, spriteTimingSupported, spriteWalkSupported, type ActorBase, type ActorPoint, type ApplyResult, type AssetKind, type PendingEdits, type PendingEditWork, type PickOutcome, type SaveResult, type SpriteCommand, type SpriteDocumentSnapshot, type SpritePreviewFrame, type SpriteStanceEntry, type SpriteStanceGroupId } from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited, FileSystemService } from "@tk-reawakened/platform-services";
import { createPortal } from "preact";
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { DiscardText, useFieldDrafts, whileFieldsWait } from "./field-drafts.tsx";
import { NumberInput } from "./number-input.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

let viewsMade = 0;
let customStancesMade = 0;

export interface SpriteViewDocument {
  readonly kind: string;
  readonly identity: SpriteDocumentSnapshot["identity"];
  getSnapshot(): SpriteDocumentSnapshot;
  subscribe(listener: () => void): () => void;
  apply(command: SpriteCommand): ApplyResult | Promise<ApplyResult>;
  save(): Promise<SaveResult>;
  resolveConflict(choice: "keep-local" | "reload"): { readonly ok: boolean; readonly message?: string } | Promise<{ readonly ok: boolean; readonly message?: string }>;
}

export interface SpriteViewProps {
  readonly doc: SpriteViewDocument;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly pickAsset?: (request: { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string }) => Promise<PickOutcome>;
  readonly open?: (path: string) => Promise<string | null>;
  /** Where this view reports edits it has accepted but not yet handed to the document, so the host's save, close and revert wait for them (#2613). */
  readonly pendingEdits?: PendingEdits;
  /** Per-view inspector outlet supplied only while this character is the active Appearance section. */
  readonly characterInspector?: HTMLElement;
}

type BaseEdit = (bases: readonly ActorBase[]) => readonly ActorBase[];
interface StanceHistoryIdentity {
  readonly key: string;
  index: number;
  readonly editId: string;
  readonly kind: "add" | "delete";
  readonly handle: string;
  readonly animation: string;
}

interface PendingStanceIdentity {
  readonly key: string;
  readonly index: number;
  readonly handle: string;
  readonly animation: string;
}


function copiedBases(bases: readonly ActorBase[]): readonly ActorBase[] {
  return bases.map((base) => ({ points: base.points.map((point) => ({ ...point })) }));
}

function pathPoints(points: readonly ActorPoint[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}


function tileAnimationPath(reference: string): boolean {
  return reference.toLowerCase().endsWith(".tan");
}

async function readProjectAsset(fs: Pick<FileSystemService, "readProject">, projectId: string, path: string): Promise<Uint8Array | null> {
  const read = await fs.readProject(projectId, path);
  return read.ok ? read.value : null;
}

function spritePoint(svg: SVGSVGElement, clientX: number, clientY: number): ActorPoint | null {
  const matrix = svg.getScreenCTM();
  if (matrix === null) return null;
  const cursor = svg.createSVGPoint();
  cursor.x = clientX;
  cursor.y = clientY;
  const point = cursor.matrixTransform(matrix.inverse());
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  return x < -40 || x > 40 || y < -40 || y > 20 ? null : { x, y };
}

/**
 * Decode the selected stance through the editor's existing faithful preview paths. The caller owns playback and the
 * current frame, so selecting or playing never touches the document (story 29.3, #2964).
 */
function useAnimationFrames(file: string, fs: Pick<FileSystemService, "readProject">, projectId: string, layout: { readonly projectFolder: string }): SpritePreviewState {
  const assetRevision = useContext(AssetRefreshContext);
  const [frames, setFrames] = useState<readonly SpritePreviewFrame[]>([]);
  const [delay, setDelay] = useState(0.167);
  const [message, setMessage] = useState("No animation assigned yet.");
  useEffect(() => {
    let active = true;
    setFrames([]);
    if (file.trim() === "") {
      setMessage("No animation assigned yet.");
      return () => { active = false; };
    }
    setMessage("Loading the preview…");
    const value = file.trim();
    const selectedPath = referencePath(layout, "animations", value);
    void fs.readProject(projectId, selectedPath).then(async (read) => {
      if (!active) return;
      if (!read.ok) {
        const missing = /not found|no such file|missing|does not exist/i.test(read.error.message);
        setMessage(missing ? `Not found in the project: ${selectedPath}.` : `Preview unavailable: ${read.error.message}`);
        return;
      }
      if (selectedPath.toLowerCase().endsWith(".gif")) {
        const gif = spriteGifPreview(read.value, selectedPath);
        if (gif === null) {
          setMessage("This GIF could not be decoded.");
          return;
        }
        setDelay(gif.delay);
        const loaded = gif.frames.map((page) => spriteAnimationCanvasPreview(page, page.width, page.height, gif.transparent));
        setFrames(loaded);
        setMessage(`Animated GIF preview: ${loaded.length} page${loaded.length === 1 ? "" : "s"}.`);
        return;
      }
      const animation = spriteAnimationPreview(read.value, selectedPath);
      if (animation === null) {
        setMessage("This animation could not be decoded.");
        return;
      }
      setDelay(animation.delay);
      const loaded: SpritePreviewFrame[] = [];
      const loadAsset = (path: string): Promise<Uint8Array | null> => readProjectAsset(fs, projectId, path.startsWith("Tiles/") ? `${reservedFolder(layout, "tiles")}/${path.slice(6)}` : path);
      for (const sourceFrame of animation.frames) {
        const reference = classifyImageReference(sourceFrame.image);
        let source: SpritePreviewFrame | null = null;
        let isPicture = false;
        if (reference.kind === "tile" || reference.kind === "singleTile" || tileAnimationPath(sourceFrame.image)) {
          source = await spriteTileFrameFromReference(sourceFrame.image, loadAsset);
        } else if (reference.kind === "tileBitmap") {
          const bitmapPath = referencePath(layout, "bitmaps", reference.path);
          const bitmap = await fs.readProject(projectId, bitmapPath);
          if (bitmap.ok) {
            source = await spriteTileBitmapPreviewFromAssets(bitmap.value, bitmapPath, loadAsset);
            isPicture = true;
          }
        } else if (reference.kind === "picture") {
          const imageFile = referencePath(layout, "bitmaps", reference.path);
          const picture = await fs.readProject(projectId, imageFile);
          if (picture.ok) source = spritePicturePreview(picture.value, imageFile);
          isPicture = true;
        }
        if (!active) return;
        if (source !== null) loaded.push(spriteAnimationCanvasPreview(
          source,
          animation.width,
          animation.height,
          isPicture ? sourceFrame.transparent : undefined,
          isPicture,
        ));
      }
      if (!active) return;
      setFrames(loaded);
      setMessage(loaded.length === 0 ? "No previewable picture frames were found in this animation." : `Animation preview: ${loaded.length} frame${loaded.length === 1 ? "" : "s"} on a ${animation.width} × ${animation.height} canvas.`);
    }).catch((error: unknown) => {
      if (active) setMessage(`Preview unavailable: ${error instanceof Error ? error.message : "project file could not be read"}`);
    });
    return () => { active = false; };
  }, [file, fs, projectId, layout, assetRevision]);
  return { frames, delay, message };
}

interface SpritePreviewState {
  readonly frames: readonly SpritePreviewFrame[];
  readonly delay: number;
  readonly message: string;
}

/** The selected stance's frames at the caller's frame; the origin crosshair marks the bottom centre (T-52). */
function AnimationPreview({ frames, frame, message, sourceLabel }: {
  readonly frames: readonly SpritePreviewFrame[];
  readonly frame: number;
  readonly message: string;
  readonly sourceLabel: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const visible = frames[frame];
  useEffect(() => {
    const target = canvas.current;
    if (visible === undefined || target === null) return;
    target.width = visible.width;
    target.height = visible.height;
    const context = target.getContext("2d");
    if (context !== null) context.putImageData(new ImageData(new Uint8ClampedArray(visible.rgba), visible.width, visible.height), 0, 0);
  }, [visible]);
  return <div class="tkr-sprite-preview" aria-label="Selected stance preview">
    {visible === undefined
      ? <p role="status">{message}</p>
      : <div class="tkr-sprite-preview-stage">
          <canvas ref={canvas} role="img" aria-label={`${sourceLabel} frame ${frame + 1} of ${frames.length}; origin crosshair at bottom centre`} />
          <svg class="tkr-sprite-preview-overlay" viewBox={`0 0 ${visible.width} ${visible.height}`} aria-hidden="true">
            <path d={`M ${visible.width / 2 - 4} ${visible.height - 1} h 8 M ${visible.width / 2} ${visible.height - 5} v 5`} stroke="red" stroke-width="1" />
          </svg>
        </div>}
    {visible !== undefined && <p role="status">{message}</p>}
  </div>;
}


function stanceGroupLegend(group: SpriteStanceGroupId): string {
  return group === "walk" ? "Directional walk animations"
    : group === "idle" ? "Directional idle animations"
      : group === "battle" ? "Battle stances"
        : "Custom stances";
}

function stanceFieldLabel(entry: SpriteStanceEntry): string {
  const kind = entry.group === "walk" ? "walking" : entry.group === "idle" ? "idle" : entry.group === "battle" ? "battle" : "custom";
  return `${entry.label} ${kind} animation`;
}

/** One custom stance's name and delete controls, with that row's own commands so they act on that slot. */
function CustomStanceRow({ formId, entry, customKey, name, disabled, supported, onInput, rename, remove, select, children }: {
  readonly formId: string;
  readonly entry: SpriteStanceEntry;
  readonly customKey: string;
  readonly name: string;
  readonly disabled: boolean;
  readonly supported: boolean;
  readonly onInput: (value: string) => void;
  readonly rename: () => void;
  readonly remove: () => void;
  readonly select: () => void;
  readonly children?: ComponentChildren;
}) {
  const commands = useEditorCommands(SPRITE_STANCE_COMMANDS, {
    select,
    rename,
    remove,
    canRename: supported && !disabled && name.trim() !== entry.label,
    canRemove: supported && !disabled,
  });
  return <CommandScope commands={commands} as="div" class="tkr-sprite-custom" data-stance={entry.id}>
    <label for={`${formId}-stance-name-${customKey}`}>Stance name
      <input id={`${formId}-stance-name-${customKey}`} value={name} disabled={disabled || !supported} onFocus={select} onInput={(event) => onInput(event.currentTarget.value)} onBlur={() => { if (!disabled) commands.execute("sprite.renameCustomStance"); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commands.execute("sprite.renameCustomStance"); } }} />
    </label>
    <CommandButton command="sprite.deleteCustomStance">Delete stance</CommandButton>
    {children}
  </CommandScope>;
}

/** The compass arrow the character's stance list shows beside a direction; other stances get a dot. */
function stanceArrow(entry: SpriteStanceEntry): string {
  if (entry.group !== "walk" && entry.group !== "idle") return "·";
  const arrows: Readonly<Record<string, string>> = {
    south: "↓", north: "↑", east: "→", west: "←", northwest: "↖", northeast: "↗", southwest: "↙", southeast: "↘",
  };
  return arrows[entry.label.toLowerCase().replace(/[^a-z]/g, "")] ?? "·";
}

function groupNoun(group: SpriteStanceGroupId): string {
  return group === "walk" ? "Walk" : group === "idle" ? "Idle" : group === "battle" ? "Battle" : "Custom";
}

/** One stance row: its own small registry, so its palette entry selects that row's stance. */
function StanceOption({ entry, selected, onSelect, arrow }: { readonly entry: SpriteStanceEntry; readonly selected: boolean; readonly onSelect: (id: string) => void; readonly arrow?: string }) {
  const commands = useEditorCommands(SPRITE_STANCE_COMMANDS, { select: () => onSelect(entry.id) });
  const assigned = entry.file.trim() !== "";
  return <CommandScope commands={commands} as="li" role="none">
    <CommandButton command="sprite.selectStance" role="option" aria-selected={selected} tabIndex={selected ? 0 : -1} data-stance={entry.id} class={`tkr-sprite-stance-option${arrow === undefined ? "" : " tkr-sprite-stance-row"}`} title={arrow === undefined || !assigned ? undefined : entry.file}>
      {arrow !== undefined && <span class="tkr-sprite-stance-arrow" aria-hidden="true">{arrow}</span>}
      <span class="tkr-sprite-stance-name">{entry.label}</span>
      {arrow === undefined
        ? <span class="tkr-sprite-stance-file">{assigned ? entry.file : "Not assigned"}</span>
        : <span class="tkr-sprite-stance-status">{assigned ? "Assigned" : <><span aria-hidden="true">—</span><span class="tkr-sr-only">Not assigned</span></>}</span>}
    </CommandButton>
  </CommandScope>;
}

/**
 * The character inspector's map sprite: the first frame of the stance the game shows on the board by default (South
 * walk), on the neutral stage. It reads the saved document only and never plays, so it costs one decode per change.
 */
export function CharacterMapSprite({ doc, fs }: { readonly doc: SpriteViewDocument; readonly fs: Pick<FileSystemService, "readProject"> }) {
  const snapshot = useDocumentSnapshot(doc);
  const layout = useMemo(() => projectLayoutForDocumentPath(snapshot.identity.path), [snapshot.identity.path]);
  const stance = defaultSpriteStance(useMemo(() => spriteStanceGroups(snapshot), [snapshot]));
  const file = stance?.file ?? "";
  const preview = useAnimationFrames(file, fs, snapshot.identity.projectId, layout);
  return <section class="tkr-character-map-sprite" aria-label="Map sprite">
    <header><h3>Map sprite</h3><span>{stance?.label ?? ""}</span></header>
    <div class="tkr-character-stage tkr-character-stage-compact">
      <AnimationPreview frames={preview.frames} frame={0} message={preview.message} sourceLabel={spriteAnimationSource(file).label} />
    </div>
  </section>;
}

/** One point row's remove command, carrying its index; the section command cannot know which row it means. */
function PointRemove({ canRemove, remove, label, compact = false }: { readonly canRemove: boolean; readonly remove: () => void; readonly label: string; readonly compact?: boolean }) {
  const commands = useEditorCommands(SPRITE_POINT_COMMANDS, { canRemove, remove });
  return <CommandScope commands={commands} as="span">
    <CommandButton command="sprite.removeShapePoint" aria-label={label} title={compact ? label : undefined}>{compact ? "✕" : label}</CommandButton>
  </CommandScope>;
}

type TimingField = "speed" | "idleTime";
const TIMING_FIELDS: readonly TimingField[] = ["speed", "idleTime"];
const timingFits = (key: TimingField, text: string): boolean => text.trim() !== "" && Number.isFinite(Number(text)) && (key === "speed" ? Number(text) > 0 : Number(text) >= 0);

export function SpriteView({ doc, fs, capabilities, onEdited, pendingEdits, pickAsset, open, characterInspector }: SpriteViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  // Counts every edit from the moment it is accepted until the document answers, queued ones included (#2613).
  const submitted = useRef(createEditTracker());
  const [formId] = useState(() => { viewsMade += 1; return `sprite-${viewsMade}`; });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftValues = useRef(drafts);
  draftValues.current = drafts;
  const appearanceDraftFailures = useRef(new Map<string, { readonly value: string; readonly message: string }>());
  type PointCoordinateDraft = { readonly value: string; readonly sequence: number; readonly baseIndex: number; readonly incomplete: boolean; readonly committed: boolean };
  const pointDrafts = useRef(new Map<string, PointCoordinateDraft>());
  const pointDraftSequence = useRef(0);
  const focusedPoint = useRef<string | null>(null);
  const pointDraftKey = (baseIndex: number, pointIndex: number, axis: "x" | "y"): string => `point:${baseIndex}:${pointIndex}:${axis}`;
  const hasUncommittedPointDrafts = (): boolean => [...pointDrafts.current.values()].some((draft) => !draft.committed);
  const pointDraftRefusal = (): string | null => {
    for (const [key, draft] of pointDrafts.current) {
      if (draft.committed) continue;
      const failure = appearanceDraftFailures.current.get(key);
      if (failure !== undefined && failure.value === draft.value) return failure.message;
      return "A polygon point coordinate is still incomplete. Enter a whole number before saving.";
    }
    return null;
  };
  /** The box each draft was typed in, for the keyboard to go back to when its text is discarded. */
  const draftBoxes = useRef(new Map<string, HTMLElement>());
  const typedIn = (key: string): void => { if (document.activeElement instanceof HTMLElement) draftBoxes.current.set(key, document.activeElement); };
  const setPointDraft = (key: string, baseIndex: number, value: string, incomplete: boolean): number => {
    typedIn(key);
    appearanceDraftFailures.current.delete(key);
    const sequence = ++pointDraftSequence.current;
    pointDrafts.current.set(key, { value, sequence, baseIndex, incomplete, committed: false });
    return sequence;
  };
  const finishPointDraft = (key: string, sequence: number): void => {
    const draft = pointDrafts.current.get(key);
    if (draft === undefined || draft.sequence !== sequence) return;
    if (focusedPoint.current === key) pointDrafts.current.set(key, { ...draft, committed: true });
    else pointDrafts.current.delete(key);
  };
  const clearPointDraftsForBase = (baseIndex: number): void => {
    for (const [key, draft] of pointDrafts.current) {
      if (draft.baseIndex === baseIndex) {
        pointDrafts.current.delete(key);
        appearanceDraftFailures.current.delete(key);
      }
    }
  };
  const [saveLocked, setSaveLocked] = useState(false);
  const saveLockedRef = useRef(false);
  const applyAppearanceDrafts = useRef<() => void>(() => {});
  const clearAllDrafts = (): void => { draftValues.current = {}; pointDrafts.current.clear(); appearanceDraftFailures.current.clear(); setDrafts({}); };
  const pendingAppearanceWork = useRef<PendingEditWork | null>(null);
  if (pendingAppearanceWork.current === null) {
    pendingAppearanceWork.current = {
      busy: () => submitted.current.busy(),
      idle: async (reason) => {
        if (reason === "explicit") applyAppearanceDrafts.current();
        else if (reason === "revert") clearAllDrafts();
        await submitted.current.idle(reason);
      },
      holdsDraft: () => Object.keys(draftValues.current).length > 0 || hasUncommittedPointDrafts(),
      refusal: (reason) => {
        if (reason !== "explicit" && reason !== "guard" && reason !== "package-preflight") return null;
        const keys = Object.keys(draftValues.current);
        for (const key of keys) {
          const failure = appearanceDraftFailures.current.get(key);
          if (failure !== undefined && failure.value === draftValues.current[key]) return failure.message;
        }
        const pointRefusal = pointDraftRefusal();
        if (pointRefusal !== null) return pointRefusal;
        return keys.length === 0 ? null : "A sprite appearance field is still uncommitted. Correct it or wait for it to be applied before saving.";
      },
      lock: (locked) => { saveLockedRef.current = locked; setSaveLocked(locked); },
    };
  }
  // A view mounted without the host's registry keeps its own, so its fields and its save still follow one rule.
  const ownEdits = useRef<PendingEdits | null>(null);
  const edits = pendingEdits ?? (ownEdits.current ??= createPendingEdits());
  useLayoutEffect(() => edits.register(pendingAppearanceWork.current!), [edits]);
  const [template, setTemplate] = useState("");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selectedStanceId, setSelectedStanceId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<SpriteStanceGroupId>("walk");
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewFrame, setPreviewFrame] = useState(0);
  const [newStanceName, setNewStanceName] = useState("");
  const newStanceInput = useRef<HTMLInputElement>(null);
  const [selectedBase, setSelectedBase] = useState(0);
  const [importPath, setImportPath] = useState("");
  const [feedback, setFeedback] = useState("");
  const [dragPreview, setDragPreview] = useState<{ readonly index: number; readonly point: ActorPoint } | null>(null);
  const draggingPoint = useRef<number | null>(null);
  const dragCoordinate = useRef<ActorPoint | null>(null);
  const suppressClick = useRef(false);
  const blockedPointerId = useRef<number | null>(null);
  const baseCanvas = useRef<SVGSVGElement>(null);
  const blockedPointerCleanup = useRef<(() => void) | null>(null);
  const finishBlockedPointer = (pointerId: number, suppress: boolean): void => {
    if (blockedPointerId.current !== pointerId) return;
    blockedPointerId.current = null;
    suppressClick.current = suppress;
    blockedPointerCleanup.current?.();
    blockedPointerCleanup.current = null;
  };
  useEffect(() => () => {
    blockedPointerCleanup.current?.();
    blockedPointerCleanup.current = null;
    blockedPointerId.current = null;
  }, []);
  const newCustomStanceKey = (): string => `${formId}-custom-${++customStancesMade}`;
  const customStanceKeys = useRef<string[] | null>(null);
  const stanceHistory = useRef(new Map<string, StanceHistoryIdentity>());
  const pendingStanceAdds = useRef<PendingStanceIdentity[]>([]);
  const pendingStanceDeletes = useRef<PendingStanceIdentity[]>([]);
  const pendingCustomStanceOperations = useRef(0);
  const observedEdits = useRef(new Map(snapshot.edits.map((edit) => [edit.editId, edit] as const)));
  const observedStances = useRef(snapshot.customStances);
  if (customStanceKeys.current === null) {
    customStanceKeys.current = snapshot.customStances.map(() => newCustomStanceKey());
  } else {
    const currentEdits = new Map(snapshot.edits.map((edit) => [edit.editId, edit] as const));
    const addedEdits = snapshot.edits.filter((edit) => !observedEdits.current.has(edit.editId));
    const removedEdits = [...observedEdits.current.values()].filter((edit) => !currentEdits.has(edit.editId)).reverse();
    let workingStances = [...observedStances.current];
    const removeIdentity = (identity: StanceHistoryIdentity, fallbackIndex = identity.index): number => {
      const keyIndex = customStanceKeys.current!.indexOf(identity.key);
      const index = keyIndex >= 0 ? keyIndex : fallbackIndex;
      if (keyIndex >= 0) customStanceKeys.current!.splice(keyIndex, 1);
      identity.index = index;
      return index;
    };
    const insertIdentity = (identity: StanceHistoryIdentity): number => {
      if (customStanceKeys.current!.includes(identity.key)) return customStanceKeys.current!.indexOf(identity.key);
      const index = Math.max(0, Math.min(identity.index, customStanceKeys.current!.length));
      customStanceKeys.current!.splice(index, 0, identity.key);
      identity.index = index;
      return index;
    };

    for (const edit of removedEdits) {
      if (edit.command.type === "delete-custom-stance") {
        const identity = stanceHistory.current.get(edit.editId);
        if (identity !== undefined) {
          const index = insertIdentity(identity);
          workingStances.splice(index, 0, { handle: identity.handle, animation: identity.animation });
        }
      } else if (edit.command.type === "add-custom-stance") {
        const identity = stanceHistory.current.get(edit.editId);
        if (identity !== undefined) {
          const index = removeIdentity(identity);
          workingStances.splice(index, 1);
        }
      }
    }
    for (const edit of addedEdits) {
      if (edit.command.type === "add-custom-stance") {
        let identity = stanceHistory.current.get(edit.editId);
        if (identity === undefined) {
          const pending = pendingStanceAdds.current.shift();
          identity = {
            key: pending?.key ?? newCustomStanceKey(), index: customStanceKeys.current.length,
            editId: edit.editId, kind: "add", handle: pending?.handle ?? edit.command.name,
            animation: pending?.animation ?? edit.command.file,
          };
          stanceHistory.current.set(identity.editId, identity);
        }
        const index = insertIdentity(identity);
        workingStances.splice(index, 0, { handle: identity.handle, animation: identity.animation });
      } else if (edit.command.type === "delete-custom-stance") {
        let identity = stanceHistory.current.get(edit.editId);
        if (identity === undefined) {
          const index = edit.command.index;
          const pendingIndex = pendingStanceDeletes.current.findIndex((pending) => pending.index === index);
          const pending = pendingIndex < 0 ? undefined : pendingStanceDeletes.current.splice(pendingIndex, 1)[0];
          const stance = workingStances[index];
          const key = pending?.key ?? customStanceKeys.current[index];
          if (key !== undefined && (pending !== undefined || stance !== undefined)) {
            identity = {
              key, index, editId: edit.editId, kind: "delete",
              handle: pending?.handle ?? stance!.handle, animation: pending?.animation ?? stance!.animation,
            };
            stanceHistory.current.set(identity.editId, identity);
          }
        }
        if (identity !== undefined) {
          const index = removeIdentity(identity, edit.command.index);
          workingStances.splice(index, 1);
        }
      }
    }
    if (pendingCustomStanceOperations.current === 0 && customStanceKeys.current.length !== snapshot.customStances.length) {
      customStanceKeys.current = snapshot.customStances.map(() => newCustomStanceKey());
      stanceHistory.current.clear();
      pendingStanceAdds.current = [];
      pendingStanceDeletes.current = [];
    }
    observedEdits.current = currentEdits;
    observedStances.current = snapshot.customStances;
  }
  const stanceKeySignature = customStanceKeys.current.join(",");
  const liveCustomDrafts = new Set(customStanceKeys.current.flatMap((id) => [`custom-name:${id}`, `custom-animation:${id}`]));
  useEffect(() => {
    setDrafts((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([key]) =>
        (!key.startsWith("custom-name:") && !key.startsWith("custom-animation:")) || liveCustomDrafts.has(key)));
      draftValues.current = next;
      return next;
    });
  }, [stanceKeySignature]);
  const [pendingBaseWorkCount, setPendingBaseWorkCount] = useState(0);
  const [pendingBaseStructureCount, setPendingBaseStructureCount] = useState(0);
  const [pendingBaseRemovalCount, setPendingBaseRemovalCount] = useState(0);
  const pendingBaseStructureCommands = useRef(0);
  const pendingBaseRemovalCommands = useRef(0);
  const pendingBaseCommands = useRef(0);
  const queuedBaseEdits = useRef<BaseEdit[]>([]);
  const baseQueue = useRef<Promise<void>>(Promise.resolve());
  const layout = useMemo(() => projectLayoutForDocumentPath(snapshot.identity.path), [snapshot.identity.path]);
  const readOnly = snapshot.readOnly !== null;
  const disabled = readOnly || snapshot.conflict !== null || snapshot.saving || saveLocked;
  const stanceGroups = useMemo(() => spriteStanceGroups(snapshot), [snapshot]);
  const activeStance = spriteStanceEntry(stanceGroups, selectedStanceId)
    ?? (selectedGroupId === "walk" ? defaultSpriteStance(stanceGroups) : stanceGroups.find((group) => group.id === selectedGroupId)?.entries[0] ?? null);
  const activeStanceId = activeStance?.id ?? null;
  const activeGroup = spriteStanceGroup(stanceGroups, activeStanceId) ?? stanceGroups.find((group) => group.id === selectedGroupId) ?? null;
  const allStanceEntries = stanceGroups.flatMap((group) => group.entries);
  const customKeyAt = (index: number): string | null => customStanceKeys.current?.[index] ?? null;
  const animationKeyFor = (entry: SpriteStanceEntry): string => entry.group === "custom"
    ? `custom-animation:${customKeyAt(entry.index) ?? `slot-${entry.index}`}`
    : `${entry.group}-${entry.index}`;
  const nameKeyFor = (entry: SpriteStanceEntry): string => `custom-name:${customKeyAt(entry.index) ?? `slot-${entry.index}`}`;
  const animationValue = activeStance === null ? "" : drafts[animationKeyFor(activeStance)] ?? activeStance.file;
  const preview = useAnimationFrames(animationValue, fs, snapshot.identity.projectId, layout);
  const assignmentPlan = planSpriteWalkAssignment(template, snapshot.movementAnimations);
  useEffect(() => {
    setPreviewFrame(0);
    setPreviewPlaying(false);
  }, [activeStanceId, animationValue]);
  useEffect(() => {
    if (preview.frames.length === 0) setPreviewFrame(0);
    else setPreviewFrame((frame) => frame % preview.frames.length);
  }, [preview.frames]);
  useEffect(() => {
    if (!previewPlaying || preview.frames.length < 2) return undefined;
    const timer = globalThis.setInterval(() => setPreviewFrame((frame) => (frame + 1) % preview.frames.length), Math.max(16, preview.delay * 1000));
    return () => globalThis.clearInterval(timer);
  }, [previewPlaying, preview.frames, preview.delay]);
  const bases = snapshot.vectorBases ?? [];
  const baseStructureDisabled = disabled || snapshot.graphicsUnavailable !== null || pendingBaseStructureCount > 0 || pendingBaseStructureCommands.current > 0;
  const baseCoordinatesDisabled = disabled || snapshot.graphicsUnavailable !== null || pendingBaseRemovalCount > 0 || pendingBaseRemovalCommands.current > 0;
  const baseDraft = useRef(copiedBases(bases));
  if (pendingBaseCommands.current === 0) baseDraft.current = copiedBases(bases);
  const selected = bases[selectedBase] ?? { points: [] };
  const selectedPoints = selected.points.map((point, index) => dragPreview?.index === index ? dragPreview.point : point);
  /** Keep why this text was refused, and draw again: the same words as the last refusal would redraw nothing. */
  const refuseDraft = (key: string, value: string, message: string): void => {
    appearanceDraftFailures.current.set(key, { value, message });
    setDrafts((current) => ({ ...current }));
  };
  const submit = async (command: SpriteCommand, draftKey?: string, draftValue?: string, refused?: (message: string) => void): Promise<boolean> => {
    const finishSubmission = submitted.current.begin();
    try {
      const result = await doc.apply(command);
      if (!result.ok) {
        if (draftKey !== undefined && draftValue !== undefined) refuseDraft(draftKey, draftValue, result.rejection.message);
        if (refused === undefined) setFeedback(result.rejection.message);
        else refused(result.rejection.message);
        return false;
      }
      if (draftKey !== undefined && draftValue !== undefined && appearanceDraftFailures.current.get(draftKey)?.value === draftValue) appearanceDraftFailures.current.delete(draftKey);
      setFeedback(saveState.note("Graphics change recorded. Save the document to keep it.") ?? "");
      onEdited({ document: doc.identity.key, editId: result.editId, label: "Edit sprite graphics" });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The graphics edit could not be applied.";
      if (draftKey !== undefined && draftValue !== undefined) refuseDraft(draftKey, draftValue, message);
      if (refused === undefined) setFeedback(message);
      else refused(message);
      return false;
    } finally {
      finishSubmission();
    }
  };
  const timingFields = useFieldDrafts<Record<TimingField, string>>({
    pendingEdits: edits,
    readOnly: readOnly || snapshot.conflict !== null || snapshot.saving,
    changed: (held) => Object.fromEntries(Object.entries(held).filter(([key, text]) => text.trim() === "" || Number(text) !== doc.getSnapshot()[key as TimingField])),
    storable: (changed) => Object.fromEntries(Object.entries(changed).filter(([key, text]) => timingFits(key as TimingField, text))),
    send: async (values) => {
      const now = doc.getSnapshot();
      const next = (key: TimingField): number => values[key] === undefined ? now[key]! : Number(values[key]);
      let reason: string | null = null;
      const accepted = await submit({ type: "set-sprite-timing", speed: next("speed"), idleTime: next("idleTime") }, undefined, undefined, (message) => { reason = message; });
      return accepted ? null : reason ?? "The change was not made.";
    },
    refusals: {
      explicit: "a movement timing field holds a value the file cannot store; correct it or discard it",
      guard: "a movement timing field holds a value that is not in the document yet; correct it or discard it",
      "package-preflight": "movement timing has an error. Fix it or discard it before packaging",
    },
  });
  const rebaseBaseDraft = (): void => {
    const committed = copiedBases(doc.getSnapshot().vectorBases ?? []);
    baseDraft.current = queuedBaseEdits.current.reduce((current, next) => next(current), committed);
  };
  const enqueueBaseWork = (work: () => Promise<void>, structural = false, removal = false): void => {
    const finishSubmission = submitted.current.begin();
    pendingBaseCommands.current += 1;
    setPendingBaseWorkCount((count) => count + 1);
    if (structural) {
      pendingBaseStructureCommands.current += 1;
      setPendingBaseStructureCount((count) => count + 1);
    }
    if (removal) {
      pendingBaseRemovalCommands.current += 1;
      setPendingBaseRemovalCount((count) => count + 1);
    }
    const finished = (): void => {
      finishSubmission();
      pendingBaseCommands.current -= 1;
      setPendingBaseWorkCount((count) => Math.max(0, count - 1));
      if (structural) {
        pendingBaseStructureCommands.current -= 1;
        setPendingBaseStructureCount((count) => Math.max(0, count - 1));
      }
      if (removal) {
        pendingBaseRemovalCommands.current -= 1;
        setPendingBaseRemovalCount((count) => Math.max(0, count - 1));
      }
    };
    baseQueue.current = baseQueue.current.then(work).then(
      () => {
        finished();
        rebaseBaseDraft();
      },
      (error: unknown) => {
        finished();
        setFeedback(error instanceof Error ? error.message : "A polygon edit could not be applied.");
      },
    );
  };
  const submitBases = (
    edit: BaseEdit,
    structural = false,
    removal = false,
    coordinateDraft?: { readonly key: string; readonly value: string; readonly sequence: number },
    clearDraftBase?: number,
  ): void => {
    queuedBaseEdits.current.push(edit);
    baseDraft.current = edit(baseDraft.current);
    enqueueBaseWork(async () => {
      const operation = queuedBaseEdits.current.shift();
      if (operation === undefined) return;
      const committed = copiedBases(doc.getSnapshot().vectorBases ?? []);
      const success = await submit(
        { type: "set-sprite-bases", bases: copiedBases(operation(committed)) },
        coordinateDraft?.key,
        coordinateDraft?.value,
      );
      if (coordinateDraft !== undefined && success) finishPointDraft(coordinateDraft.key, coordinateDraft.sequence);
      if (clearDraftBase !== undefined && success) clearPointDraftsForBase(clearDraftBase);
    }, structural, removal);
  };
  const setDraft = (key: string, value: string): void => {
    if (saveLockedRef.current) return;
    typedIn(key);
    appearanceDraftFailures.current.delete(key);
    const next = { ...draftValues.current, [key]: value };
    draftValues.current = next;
    setDrafts(next);
  };
  const clearDraft = (key: string, submitted: string): void => {
    if (draftValues.current[key] !== submitted) return;
    appearanceDraftFailures.current.delete(key);
    const next = { ...draftValues.current };
    delete next[key];
    draftValues.current = next;
    setDrafts(next);
  };
  const addCustomStance = async (name: string): Promise<void> => {
    const pending = { key: newCustomStanceKey(), index: doc.getSnapshot().customStances.length, handle: name, animation: "" };
    pendingStanceAdds.current.push(pending);
    pendingCustomStanceOperations.current += 1;
    const success = await submit({ type: "add-custom-stance", name, file: "" });
    pendingCustomStanceOperations.current -= 1;
    if (!success) {
      const pendingIndex = pendingStanceAdds.current.indexOf(pending);
      if (pendingIndex >= 0) pendingStanceAdds.current.splice(pendingIndex, 1);
    }
    setDrafts((current) => ({ ...current }));
  };
  const deleteCustomStance = async (index: number): Promise<void> => {
    const stance = doc.getSnapshot().customStances[index];
    const key = customStanceKeys.current![index];
    if (stance === undefined || key === undefined) return;
    const pending = { key, index, handle: stance.handle, animation: stance.animation };
    pendingStanceDeletes.current.push(pending);
    pendingCustomStanceOperations.current += 1;
    const success = await submit({ type: "delete-custom-stance", index });
    pendingCustomStanceOperations.current -= 1;
    if (!success) {
      const pendingIndex = pendingStanceDeletes.current.indexOf(pending);
      if (pendingIndex >= 0) pendingStanceDeletes.current.splice(pendingIndex, 1);
    }
    setDrafts((current) => ({ ...current }));
  };
  const saveSprite = async (): Promise<void> => {
    // Every edit this document's views have accepted, this view's and its sibling's, reaches the document before it is written.
    edits.lock(true);
    try {
      const settled = await edits.settle("explicit");
      if (!settled.ok) { setFeedback(`Nothing was saved: ${settled.message}`); return; }
      const result = await doc.save();
      setFeedback(result.ok ? saveState.note("Sprite saved.") ?? "" : result.failure.message);
    } finally {
      edits.lock(false);
    }
  };
  const setPoint = (pointIndex: number, axis: "x" | "y", rawValue: string, value: number): void => {
    if (saveLockedRef.current || disabled || snapshot.graphicsUnavailable !== null || pendingBaseRemovalCommands.current > 0) return;
    const baseIndex = selectedBase;
    const key = pointDraftKey(baseIndex, pointIndex, axis);
    const sequence = setPointDraft(key, baseIndex, rawValue, !Number.isInteger(value));
    if (!Number.isInteger(value)) return;
    submitBases((current) => {
      const next = copiedBases(current);
      const points = [...(next[baseIndex]?.points ?? [])];
      const point = points[pointIndex];
      if (point === undefined) return current;
      points[pointIndex] = { ...point, [axis]: value };
      const changed = [...next];
      changed[baseIndex] = { points };
      return changed;
    }, false, false, { key, value: rawValue, sequence });
  };
  const leavePoint = (key: string): void => {
    if (focusedPoint.current === key) focusedPoint.current = null;
    const draft = pointDrafts.current.get(key);
    if (draft?.committed === true) pointDrafts.current.delete(key);
    // Drawn again, so the reason and Discard show for a number left unfinished.
    else if (draft !== undefined) setDrafts((current) => ({ ...current }));
  };
  /** File names, stance names and polygon numbers the sprite refused or that were left unfinished. */
  const refusedDrafts = [
    ...Object.keys(drafts).filter((key) => appearanceDraftFailures.current.get(key)?.value === drafts[key]),
    ...[...pointDrafts.current].filter(([key, draft]) => !draft.committed && (appearanceDraftFailures.current.get(key)?.value === draft.value
      || draft.incomplete && focusedPoint.current !== key)).map(([key]) => key),
  ];
  const discardRefusedDrafts = (): void => {
    const box = draftBoxes.current.get(refusedDrafts[0]!);
    const next = { ...draftValues.current };
    for (const key of refusedDrafts) {
      delete next[key];
      pointDrafts.current.delete(key);
      appearanceDraftFailures.current.delete(key);
    }
    draftValues.current = next;
    setDrafts(next);
    setFeedback("");
    if (box?.isConnected === true) box.focus();
  };
  const refusedLine = refusedDrafts.length > 0 && <p class="tkr-board-object-problem">
    <span id={`${formId}-appearance-problem`} role="alert">{appearanceDraftFailures.current.get(refusedDrafts[0]!)?.message ?? "A polygon point needs a whole number."}</span>{" "}
    <DiscardText disabled={disabled} describedBy={`${formId}-appearance-problem`} discard={discardRefusedDrafts} /></p>;
  const pointInputValue = (baseIndex: number, pointIndex: number, axis: "x" | "y", value: number): string | number | undefined => {
    const key = pointDraftKey(baseIndex, pointIndex, axis);
    const draft = pointDrafts.current.get(key);
    if (draft === undefined) return value;
    return draft.incomplete && focusedPoint.current === key ? undefined : draft.value;
  };
  const movePoint = (pointIndex: number, point: ActorPoint): void => {
    if (disabled || snapshot.graphicsUnavailable !== null || pendingBaseRemovalCommands.current > 0) return;
    const baseIndex = selectedBase;
    submitBases((current) => {
      const next = copiedBases(current);
      const points = [...(next[baseIndex]?.points ?? [])];
      if (points[pointIndex] === undefined) return current;
      points[pointIndex] = point;
      const changed = [...next];
      changed[baseIndex] = { points };
      return changed;
    });
  };
  const replaceBase = (index: number, points: readonly ActorPoint[]): void => {
    if (disabled || snapshot.graphicsUnavailable !== null) return;
    submitBases((current) => {
      const next = [...copiedBases(current)];
      next[index] = { points: points.map((point) => ({ ...point })) };
      return next;
    }, true, false, undefined, index);
  };
  const appendBasePoint = (index: number, point: ActorPoint): void => {
    if (baseStructureDisabled) return;
    submitBases((current) => {
      const next = [...copiedBases(current)];
      const base = next[index];
      if (base === undefined) return current;
      next[index] = { points: [...base.points, { ...point }] };
      return next;
    }, true, false, undefined, index);
  };
  const removeBasePoint = (index: number, pointIndex: number): void => {
    if (baseStructureDisabled) return;
    submitBases((current) => {
      const next = [...copiedBases(current)];
      const base = next[index];
      if (base === undefined || base.points.length <= 3 || base.points[pointIndex] === undefined) return current;
      next[index] = { points: base.points.filter((_point, candidate) => candidate !== pointIndex) };
      return next;
    }, true, true);
  };
  const applyWizard = async (): Promise<void> => {
    const plan = planSpriteWalkAssignment(template, snapshot.movementAnimations);
    if (!plan.ok) {
      setFeedback(plan.message);
      return;
    }
    for (const row of plan.rows) {
      if (!await submit({ type: "set-sprite-animation", group: "walk", index: row.index, file: row.file })) return;
    }
    setFeedback("Assigned all eight walk directions from the filename template.");
    setWizardOpen(false);
  };
  const importBases = (): void => {
    const path = importPath.trim().replaceAll("\\", "/");
    if (path === "") return;
    const kind = kindForPath(path);
    if (kind === null || (kind.id !== "character" && kind.id !== "item")) {
      setFeedback("Choose another character (.tem) or item (.itm) sprite.");
      return;
    }
    const actorKind: "character" | "item" = kind.id === "character" ? "character" : "item";
    const projectId = snapshot.identity.projectId;
    enqueueBaseWork(async () => {
      const read = await fs.readProject(projectId, path);
      if (!read.ok) {
        setFeedback(`Could not import bases: ${read.error.message}`);
        return;
      }
      const imported = spriteBasesFromFile(actorKind, read.value, path);
      if (imported === null) {
        setFeedback("Could not read the selected sprite's collision and activation bases.");
        return;
      }
      if (imported.unavailable !== null || imported.bases === null || imported.bases.length !== 2) {
        setFeedback("The selected sprite format does not store a collision and activation base pair.");
        return;
      }
      await submit({ type: "set-sprite-bases", bases: copiedBases(imported.bases) });
    }, true);
  };

  const chooseAnimation = async (): Promise<void> => {
    if (activeStance === null) return;
    const group = activeStance.group;
    const groupLabel = `${activeStance.label} ${group === "walk" ? "walking" : group === "idle" ? "idle" : group === "battle" ? "battle" : "custom"} animation`;
    const origin = snapshot.identity.path;
    const result = await pickAsset?.({ kind: "animations", extensions: [".anm", ".gif"], field: `Choose ${groupLabel}` });
    if (result?.chosen !== true || doc.identity.path !== origin) return;
    const success = await submit({ type: "set-sprite-animation", group, index: activeStance.index, file: result.reference });
    if (success) clearDraft(animationKeyFor(activeStance), animationValue);
  };
  const openAnimation = async (): Promise<void> => {
    const reference = animationValue.trim();
    if (reference === "" || open === undefined || activeStance === null) return;
    const origin = snapshot.identity.path;
    const message = await open(referencePath(layout, "animations", reference));
    if (doc.identity.path === origin && message !== null) setFeedback(message);
  };
  const createStance = async (): Promise<void> => {
    const name = (newStanceInput.current?.value ?? newStanceName).trim();
    if (name === "") {
      setFeedback("Type a name for the new custom stance.");
      return;
    }
    await addCustomStance(name);
    setNewStanceName("");
    if (newStanceInput.current !== null) newStanceInput.current.value = "";
  };
  const renameRow = async (entry: SpriteStanceEntry, draft: string): Promise<void> => {
    const stance = snapshot.customStances[entry.index];
    const name = draft.trim();
    if (stance !== undefined && name === "") {
      refuseDraft(nameKeyFor(entry), draft, "Enter a stance name.");
      return;
    }
    if (stance === undefined || name === stance.handle) return;
    const success = await submit({ type: "rename-custom-stance", index: entry.index, name }, nameKeyFor(entry), draft);
    if (success) clearDraft(nameKeyFor(entry), draft);
  };
  applyAppearanceDrafts.current = () => {
    const current = draftValues.current;
    for (const entry of allStanceEntries) {
      const animationKey = animationKeyFor(entry);
      const animation = current[animationKey];
      if (animation !== undefined) {
        if (animation === entry.file) clearDraft(animationKey, animation);
        else void submit({ type: "set-sprite-animation", group: entry.group, index: entry.index, file: animation.trim() }, animationKey, animation).then((success) => {
          if (success) clearDraft(animationKey, animation);
        });
      }
      if (entry.group === "custom") {
        const nameKey = nameKeyFor(entry);
        const name = current[nameKey];
        const stance = snapshot.customStances[entry.index];
        if (name !== undefined && stance !== undefined && name.trim() === stance.handle) clearDraft(nameKey, name);
        else if (name !== undefined) void renameRow(entry, name);
      }
    }
  };
  const removeRow = async (entry: SpriteStanceEntry): Promise<void> => {
    await deleteCustomStance(entry.index);
  };
  const usePreset = (preset: "small" | "large" | "diamond"): void => {
    if (snapshot.graphicsUnavailable !== null) return;
    const points = preset === "small" ? (selectedBase === 0 ? DEFAULT_SMALL : DEFAULT_SMALL_ACTIVATION)
      : preset === "large" ? (selectedBase === 0 ? DEFAULT_LARGE : DEFAULT_LARGE_ACTIVATION)
        : (selectedBase === 0 ? ISO_DIAMOND : ISO_ACTIVATION);
    replaceBase(selectedBase, points);
  };

  const moveStanceFocus = (event: KeyboardEvent): void => {
    const list = event.currentTarget as HTMLElement;
    const options = [...list.querySelectorAll<HTMLElement>('[role="option"]')];
    const index = options.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const last = options.length - 1;
    const target = event.key === "ArrowDown" || event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowUp" || event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    options[target]?.focus();
    options[target]?.click();
  };
  const commands = useEditorCommands(SPRITE_APPEARANCE_COMMANDS, {
    actorType: snapshot.actorType,
    selectedStanceId: activeStanceId,
    selectedLabel: activeStance?.label ?? "",
    selectedGroup: activeGroup?.id ?? null,
    playing: previewPlaying,
    frameCount: preview.frames.length,
    wizardOpen,
    wizardValid: assignmentPlan.ok,
    canAssignWalk: spriteWalkSupported(snapshot.actorType, snapshot.minor),
    customSupported: spriteCustomSupported(snapshot.actorType, snapshot.minor),
    pickerAvailable: pickAsset !== undefined,
    canOpenAnimation: open !== undefined && /\.anm$/i.test(animationValue.trim()),
    shapeAvailable: snapshot.graphicsUnavailable === null,
    shapeEditable: !disabled && snapshot.graphicsUnavailable === null,
    canSave: !disabled && !snapshot.saving,
    conflict: snapshot.conflict !== null,
    canReload: snapshot.conflict !== null && capabilities.has("conflictReload") && snapshot.conflict.externalTitle !== null,
    togglePlayback: () => setPreviewPlaying((playing) => !playing),
    stepFrame: (delta) => setPreviewFrame((frame) => preview.frames.length === 0 ? 0 : (frame + delta + preview.frames.length) % preview.frames.length),
    selectGroup: (group) => {
      setSelectedGroupId(group);
      setSelectedStanceId(stanceGroups.find((entry) => entry.id === group)?.entries[0]?.id ?? null);
      setPreviewFrame(0);
    },
    openWizard: () => setWizardOpen(true),
    applyWizard,
    cancelWizard: () => setWizardOpen(false),
    createCustomStance: createStance,
    chooseAnimation,
    openAnimation,
    selectBase: (base) => setSelectedBase(base),
    addPoint: () => appendBasePoint(selectedBase, { x: 0, y: 0 }),
    usePreset,
    importBases,
    save: saveSprite,
    keepLocal: async () => {
      const result = await Promise.resolve(doc.resolveConflict("keep-local"));
      setFeedback(result.ok ? "Conflict resolved; local edits are ready to save." : result.message ?? "Could not keep local changes.");
    },
    reload: async () => {
      const result = await whileFieldsWait(edits, async () => {
        const answered = await doc.resolveConflict("reload");
        // Text typed against the version being replaced goes with it.
        if (answered.ok) { setDrafts({}); timingFields.discard(TIMING_FIELDS); }
        return answered;
      });
      setFeedback(result.ok ? "Reloaded the file from disk." : result.message ?? "Could not reload the file.");
    },
  });

  const animationSource = spriteAnimationSource(animationValue);
  const characterPresentation = characterInspector !== undefined;
  const playback = <div class="tkr-sprite-playback" role="group" aria-label="Preview playback">
    {previewPlaying
      ? <CommandButton command="sprite.pausePreview">Pause</CommandButton>
      : <CommandButton command="sprite.playPreview">Play</CommandButton>}
    <CommandButton command="sprite.previousFrame" aria-label="Previous preview frame">Previous frame</CommandButton>
    <CommandButton command="sprite.nextFrame" aria-label="Next preview frame">Next frame</CommandButton>
    <span role="status" aria-live="polite">Frame {preview.frames.length === 0 ? 0 : previewFrame + 1} of {preview.frames.length}</span>
  </div>;

  /** One stance's animation reference with its pickers; the character inspector shows only the selected one. */
  const animationEditor = (entry: SpriteStanceEntry, selected: boolean): ComponentChildren => {
    const key = animationKeyFor(entry);
    const value = drafts[key] ?? entry.file;
    const label = stanceFieldLabel(entry);
    return <>
      {selected && animationSource.kind !== "empty" && <p class="tkr-sprite-source">Source: {animationSource.label}</p>}
      <label for={`${formId}-${entry.group}-${entry.index}-animation`}>{characterPresentation ? <span class="tkr-sr-only">{label}</span> : label}
        <input id={`${formId}-${entry.group}-${entry.index}-animation`} type="text" value={value} placeholder="hero_walk_s.anm or hero.gif" aria-label={`${entry.label} animation file`} disabled={disabled || !entry.supported} onFocus={() => { setSelectedGroupId(entry.group); setSelectedStanceId(entry.id); }} onInput={(event) => setDraft(key, event.currentTarget.value)} onBlur={() => {
          if (value !== entry.file && entry.supported && !disabled) void submit({ type: "set-sprite-animation", group: entry.group, index: entry.index, file: value.trim() }, key, value).then((success) => { if (success) clearDraft(key, value); });
        }} />
      </label>
      {!characterPresentation && <small>Project-relative animation file (.anm or animated .gif).</small>}
      {selected && (entry.supported && (pickAsset !== undefined || (open !== undefined && /\.anm$/i.test(value.trim())))) && <div class="tkr-sprite-reference-actions">
        {entry.supported && pickAsset !== undefined && <CommandButton command="sprite.chooseAnimation" aria-label={`Choose ${label}`}>{characterPresentation ? "Choose…" : "Choose"}</CommandButton>}
        {entry.supported && open !== undefined && /\.anm$/i.test(value.trim()) && <CommandButton command="sprite.openAnimation" aria-label={`Open ${label}`}>Open</CommandButton>}
      </div>}
      {selected && !characterPresentation && <AnimationPreview frames={preview.frames} frame={previewFrame} message={preview.message} sourceLabel={animationSource.label} />}
      {selected && !characterPresentation && playback}
    </>;
  };
  const stanceField = (entry: SpriteStanceEntry, selected: boolean): ComponentChildren => {
    const customKey = entry.group === "custom" ? customKeyAt(entry.index) : null;
    const name = customKey === null ? "" : drafts[`custom-name:${customKey}`] ?? entry.label;
    return entry.group === "custom" && customKey !== null
      ? <CustomStanceRow
          key={entry.id}
          formId={formId}
          entry={entry}
          customKey={customKey}
          name={name}
          disabled={disabled}
          supported={entry.supported}
          onInput={(next) => setDraft(`custom-name:${customKey}`, next)}
          rename={() => { void renameRow(entry, name); }}
          remove={() => { void removeRow(entry); }}
          select={() => { setSelectedGroupId(entry.group); setSelectedStanceId(entry.id); }}
        >{animationEditor(entry, selected)}</CustomStanceRow>
      : <div key={entry.id} class="tkr-sprite-stance-field" data-selected={selected ? "true" : undefined}>{animationEditor(entry, selected)}</div>;
  };
  const wizard = activeGroup?.id === "walk" && activeGroup.supported ? (wizardOpen
    ? <div class="tkr-sprite-wizard" role="group" aria-label="Walk assignment wizard">
        <label for={`${formId}-template`}>Assign all walk directions from filename template
          <input id={`${formId}-template`} value={template} placeholder="hero_walk_*.anm" aria-label="Walk filename template" aria-describedby={`${formId}-template-help`} onInput={(event) => setTemplate(event.currentTarget.value)} disabled={disabled} />
        </label>
        <small id={`${formId}-template-help`}>Replace * with S, N, E, W, NW, NE, SW or SE, in that order.</small>
        {assignmentPlan.ok
          ? <table><caption>Affected walk assignments</caption><thead><tr><th scope="col">Direction</th><th scope="col">Current</th><th scope="col">New</th></tr></thead>
              <tbody>{assignmentPlan.rows.map((row) => <tr key={row.code}><th scope="row">{row.direction} ({row.code})</th><td>{row.previous.trim() === "" ? "Not assigned" : row.previous}</td><td>{row.file}</td></tr>)}</tbody></table>
          : <p role="alert">{assignmentPlan.message}</p>}
        <div role="group" aria-label="Apply or cancel the walk assignments">
          <CommandButton command="sprite.applyAssignmentWizard">Apply eight assignments</CommandButton>
          <CommandButton command="sprite.cancelAssignmentWizard">Cancel</CommandButton>
        </div>
      </div>
    : <CommandButton command="sprite.openAssignmentWizard" class="tkr-sprite-wizard-open">Assign all walk directions…</CommandButton>) : null;
  const timingSupported = spriteTimingSupported(snapshot.actorType, snapshot.minor) && snapshot.speed !== null && snapshot.idleTime !== null;
  const timingWrong = TIMING_FIELDS.filter((key) => timingFields.drafts[key] !== undefined && !timingFits(key, timingFields.drafts[key]!) || timingFields.refusal?.fields.includes(key) === true);
  const timingBox = (key: TimingField, label: string, name: string, stored: number) => <label>{label}<span class="tkr-unit-field">
    <NumberInput id={`${formId}-${key}`} label={name} field={key} value={timingFields.drafts[key] ?? stored} disabled={disabled} invalid={timingWrong.includes(key)}
      describedBy={timingWrong.includes(key) ? `${formId}-${key}-problem` : undefined} onText={(text) => timingFields.stage(key, text)} /><span aria-hidden="true">s</span></span></label>;
  const timingProblem = (key: TimingField): string => timingFields.drafts[key] !== undefined && !timingFits(key, timingFields.drafts[key]!)
    ? key === "speed" ? "Speed must be greater than zero." : "Idle delay cannot be negative." : timingFields.refusal?.message ?? "";
  const timing = <fieldset disabled={disabled} class="tkr-sprite-timing">
    <legend>Movement timing</legend>
    {timingSupported
      ? <div class="tkr-sprite-timing-fields" {...timingFields.events}>
          {timingBox("speed", characterPresentation ? "Seconds per step" : "Speed (seconds per step)", "Speed (seconds per step)", snapshot.speed!)}
          {timingBox("idleTime", characterPresentation ? "Seconds before idle" : "Idle delay (seconds)", "Idle delay (seconds)", snapshot.idleTime!)}
          {timingWrong.map((key) => <p key={key} class="tkr-board-object-problem"><span key={timingFields.refusal?.key} id={`${formId}-${key}-problem`} role="alert">{timingProblem(key)}</span>{" "}
            <DiscardText disabled={disabled} describedBy={`${formId}-${key}-problem`} discard={() => timingFields.discard([key], () => document.getElementById(`${formId}-${key}`)?.focus())} /></p>)}
        </div>
      : <p>This file version does not store movement speed and idle delay.</p>}
  </fieldset>;
  const baseCanvasElement = /* The canvas is the drawing surface itself, not a control: its click adds a point at that pixel and every edit goes through the same polygon edit command as the table. */
    <svg ref={baseCanvas} data-editor-commands="exclude" class="tkr-sprite-base-canvas" viewBox="-40 -40 80 60" role="img" aria-label={`Sprite origin and ${selectedBase === 0 ? "collision" : "activation"} polygon. Click to add a point; drag a point to move it.`} data-base={selectedBase === 0 ? "collision" : "activation"} onClick={(event) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      const point = spritePoint(event.currentTarget, event.clientX, event.clientY);
      if (point !== null) appendBasePoint(selectedBase, point);
    }} onPointerDown={(event) => {
      if (baseStructureDisabled || pendingBaseStructureCommands.current > 0) {
        event.preventDefault();
        blockedPointerCleanup.current?.();
        const pointerId = event.pointerId;
        blockedPointerId.current = pointerId;
        const onPointerUp = (nativeEvent: PointerEvent): void => {
          if (nativeEvent.pointerId === pointerId) finishBlockedPointer(pointerId, baseCanvas.current?.contains(nativeEvent.target as Node) ?? false);
        };
        const onPointerCancel = (nativeEvent: PointerEvent): void => {
          if (nativeEvent.pointerId === pointerId) finishBlockedPointer(pointerId, false);
        };
        window.addEventListener("pointerup", onPointerUp, true);
        window.addEventListener("pointercancel", onPointerCancel, true);
        blockedPointerCleanup.current = () => {
          window.removeEventListener("pointerup", onPointerUp, true);
          window.removeEventListener("pointercancel", onPointerCancel, true);
        };
        try {
          event.currentTarget.setPointerCapture(pointerId);
        } catch {
          // Window listeners still clear the gesture if this host cannot capture synthetic pointers.
        }
        return;
      }
      const indexValue = (event.target as Element).getAttribute("data-point-index");
      if (indexValue === null) return;
      const index = Number(indexValue);
      event.preventDefault();
      draggingPoint.current = index;
      dragCoordinate.current = selected.points[index] ?? null;
      setDragPreview({ index, point: selected.points[index]! });
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Keep the in-SVG drag usable in hosts that do not implement pointer capture.
      }
    }} onPointerMove={(event) => {
      const index = draggingPoint.current;
      if (index === null) return;
      const point = spritePoint(event.currentTarget, event.clientX, event.clientY);
      if (point === null) return;
      dragCoordinate.current = point;
      setDragPreview({ index, point });
    }} onPointerUp={(event) => {
      if (blockedPointerId.current === event.pointerId) {
        finishBlockedPointer(event.pointerId, baseCanvas.current?.contains(event.target as Node) ?? true);
        return;
      }
      const index = draggingPoint.current;
      if (index === null) return;
      const point = spritePoint(event.currentTarget, event.clientX, event.clientY) ?? dragCoordinate.current;
      if (point !== null) movePoint(index, point);
      draggingPoint.current = null;
      dragCoordinate.current = null;
      setDragPreview(null);
      suppressClick.current = true;
    }} onPointerCancel={(event) => {
      if (blockedPointerId.current === event.pointerId) finishBlockedPointer(event.pointerId, false);
      suppressClick.current = false;
      draggingPoint.current = null;
      dragCoordinate.current = null;
      setDragPreview(null);
    }} onLostPointerCapture={(event) => {
      if (blockedPointerId.current === event.pointerId) finishBlockedPointer(event.pointerId, false);
    }}>
      <line x1="0" y1="-40" x2="0" y2="20" aria-hidden="true" />
      <line x1="-40" y1="0" x2="40" y2="0" aria-hidden="true" />
      <circle cx="0" cy="0" r="1.5" aria-label="Sprite origin" />
      <polygon points={pathPoints(selectedPoints)} aria-label={`${selectedBase === 0 ? "Collision" : "Activation"} polygon`} />
      {selectedPoints.map((point, index) => <circle key={index} data-point-index={index} cx={point.x} cy={point.y} r="2" aria-label={`Point ${index + 1}: ${point.x}, ${point.y}`} />)}
    </svg>;
  const pointTable = <table><caption>{selectedBase === 0 ? "Collision" : "Activation"} polygon points</caption><thead><tr><th scope="col">Point</th><th scope="col">X</th><th scope="col">Y</th><th scope="col">Action</th></tr></thead>
    <tbody>{selected.points.map((point, index) => <tr key={index}><th scope="row">{index + 1}</th>
      <td><label class="tkr-sr-only" for={`${formId}-x-${index}`}>Point {index + 1} X</label><input id={`${formId}-x-${index}`} type="number" min="-2147483648" max="2147483647" step="1" value={pointInputValue(selectedBase, index, "x", point.x)} disabled={baseCoordinatesDisabled} onFocus={() => { focusedPoint.current = pointDraftKey(selectedBase, index, "x"); }} onBlur={() => leavePoint(pointDraftKey(selectedBase, index, "x"))} onInput={(event) => setPoint(index, "x", event.currentTarget.value, event.currentTarget.valueAsNumber)} /></td>
      <td><label class="tkr-sr-only" for={`${formId}-y-${index}`}>Point {index + 1} Y</label><input id={`${formId}-y-${index}`} type="number" min="-2147483648" max="2147483647" step="1" value={pointInputValue(selectedBase, index, "y", point.y)} disabled={baseCoordinatesDisabled} onFocus={() => { focusedPoint.current = pointDraftKey(selectedBase, index, "y"); }} onBlur={() => leavePoint(pointDraftKey(selectedBase, index, "y"))} onInput={(event) => setPoint(index, "y", event.currentTarget.value, event.currentTarget.valueAsNumber)} /></td>
      <td><PointRemove canRemove={!baseStructureDisabled && selected.points.length > 3} remove={() => removeBasePoint(selectedBase, index)} label={`Remove point ${index + 1}`} compact={characterPresentation} /></td>
    </tr>)}</tbody></table>;
  const shapeTools = <>
    <CommandButton command="sprite.addShapePoint">Add polygon point at origin</CommandButton>
    <div role="group" aria-label="Polygon shape presets" class="tkr-sprite-shape-presets">
      <CommandButton command="sprite.useSmallShape">Small rectangle</CommandButton>
      <CommandButton command="sprite.useLargeShape">Large rectangle</CommandButton>
      <CommandButton command="sprite.useDiamondShape">Isometric diamond</CommandButton>
    </div>
    <label>Import bases from another sprite<input value={importPath} placeholder="Chrs/hero.tem or Item/key.itm" onInput={(event) => setImportPath(event.currentTarget.value)} /></label>
    <CommandButton command="sprite.importShapeBases">Import both bases</CommandButton>
  </>;
  const conflictBlock = snapshot.conflict !== null && <div role="group" aria-label="External file conflict" class="tkr-sprite-conflict">
    <p role="status">{snapshot.conflict.message}</p>
    <CommandButton command="sprite.keepLocalEdits">Keep local edits</CommandButton>
    {capabilities.has("conflictReload") && snapshot.conflict.externalTitle !== null
      ? <CommandButton command="sprite.reloadFromDisk">Reload from disk</CommandButton>
      : <p role="note">This host cannot safely reload the file in place. Both versions remain unchanged.</p>}
  </div>;

  if (characterPresentation) {
    // The character's Appearance section (connected-editor mockup): stances and a large preview in the document, the
    // selected stance's assignment and the sprite bases in the inspector. Every control of the shared view remains.
    const familyEntryLabel = activeGroup?.id === "walk" || activeGroup?.id === "idle" ? "Direction" : "Stance";
    const stanceRows = activeGroup === null ? [] : activeGroup.entries;
    const inspectorContent = <div class="tkr-sprite-stance-detail tkr-character-appearance-inspector">
      <header class="tkr-character-inspector-stance">
        <span class="tkr-character-inspector-stance-icon" aria-hidden="true" />
        <div><h2>{activeStance?.label ?? "No stance selected"}</h2><p>{activeGroup === null ? "" : `${groupNoun(activeGroup.id)} stance`}</p></div>
      </header>
      <section class="tkr-character-inspector-section" aria-label="Assigned animation">
        <h3>Assigned animation</h3>
        {activeStance === null
          ? <p role="status">{allStanceEntries.length === 0 ? "This file has no stance slots." : "No stance selected."}</p>
          : <fieldset disabled={disabled || !activeStance.supported}>
              <legend class="tkr-sr-only">{stanceGroupLegend(activeStance.group)}</legend>
              {activeGroup?.note !== null && activeGroup?.note !== undefined && <p role="note">{activeGroup.note}</p>}
              {stanceField(activeStance, true)}
            </fieldset>}
      </section>
      <section class="tkr-character-inspector-section" aria-label="Sprite bases">
        <h3>Sprite bases</h3>
        <fieldset disabled={disabled || snapshot.graphicsUnavailable !== null}>
          <legend class="tkr-sr-only">Collision and activation bases</legend>
          {snapshot.graphicsUnavailable !== null && <p role="status">{snapshot.graphicsUnavailable}</p>}
          {snapshot.graphicsUnavailable === null && <>
            <div role="group" aria-label="Choose a polygon to edit" class="tkr-sprite-base-choice">
              <CommandButton command="sprite.selectCollisionBase" aria-pressed={selectedBase === 0} aria-label="Collision polygon">Collision</CommandButton>
              <CommandButton command="sprite.selectActivationBase" aria-pressed={selectedBase === 1} aria-label="Activation polygon">Activation</CommandButton>
            </div>
            {baseCanvasElement}
            <p class="tkr-character-inspector-hint">Pixels relative to the sprite's feet. Click to add a point; drag one to move it.</p>
            <details class="tkr-sprite-points">
              <summary>Points</summary>
              {pointTable}
              {shapeTools}
            </details>
          </>}
        </fieldset>
      </section>
    </div>;
    return <CommandScope commands={commands} as="section" class="tkr-sprite-graphics tkr-character-graphics" aria-label={`${snapshot.actorType} sprite graphics`}>
      <CommandButton command="sprite.saveGraphics" hidden data-editor-save="true" aria-label="Save" />
      {readOnly && <p role="status">Read-only: {snapshot.readOnly?.message}</p>}
      {conflictBlock}
      {snapshot.saveError !== null && <p role="alert">{snapshot.saveError.message}</p>}
      <section class="tkr-character-section tkr-character-appearance" aria-labelledby={`${formId}-stances-heading`}>
        <h3 id={`${formId}-stances-heading`}>Stances</h3>
        <div class="tkr-sprite-family-tabs" role="group" aria-label="Stance families">
          {/* Only the families this kind stores: an item has no battle stances, an enemy no walk or idle (29.3). */}
          {(["walk", "idle", "battle", "custom"] as const).filter((group) => stanceGroups.some((entry) => entry.id === group)).map((group) => <CommandButton key={group} command={`sprite.select${group[0]!.toUpperCase()}${group.slice(1)}Stances`} aria-pressed={activeGroup?.id === group}>{group[0]!.toUpperCase()}{group.slice(1)}</CommandButton>)}
        </div>
        <div class="tkr-character-appear-grid">
          <nav class="tkr-sprite-stance-list" aria-label={`${snapshot.actorType} stance list`}>
            <p class="tkr-character-stance-heading" id={`${formId}-family-heading`}>{familyEntryLabel}</p>
            {activeGroup?.note !== null && activeGroup?.note !== undefined && <p role="note">{activeGroup.note}</p>}
            {stanceRows.length === 0
              ? <p class="tkr-character-stance-empty">{activeGroup?.id === "custom" ? "No custom stances yet." : "No stances in this family."}</p>
              : <ul role="listbox" aria-label={`${activeGroup?.label ?? ""} stances`} onKeyDown={moveStanceFocus} class="tkr-character-stance-rows">
                  {stanceRows.map((entry) => <StanceOption key={entry.id} entry={entry} arrow={stanceArrow(entry)} selected={entry.id === activeStanceId} onSelect={(id) => { if (id !== activeStanceId) { setSelectedGroupId(entry.group); setSelectedStanceId(id); setPreviewFrame(0); } }} />)}
                </ul>}
            {activeGroup?.id === "custom" && <form class="tkr-sprite-new-stance" onSubmit={(event) => { event.preventDefault(); setNewStanceName(newStanceInput.current?.value ?? ""); commands.execute("sprite.createCustomStance"); }}>
              <label for={`${formId}-new-stance`}>New custom stance name
                <input ref={newStanceInput} id={`${formId}-new-stance`} name="stance-name" value={newStanceName} maxLength={128} disabled={disabled || !spriteCustomSupported(snapshot.actorType, snapshot.minor)} onInput={(event) => setNewStanceName(event.currentTarget.value)} />
              </label>
              <CommandButton command="sprite.createCustomStance">Add custom stance</CommandButton>
            </form>}
            {wizard}
          </nav>
          <section class="tkr-character-preview" aria-label="Selected stance preview">
            <p class="tkr-character-stance-heading">{activeGroup === null ? "" : `${groupNoun(activeGroup.id)} · `}{activeStance?.label ?? "No stance selected"}</p>
            {activeStance === null
              ? <div class="tkr-character-stage"><p>Select a stance family with available entries to preview it.</p></div>
              : <>
                  <div class="tkr-character-stage"><AnimationPreview frames={preview.frames} frame={previewFrame} message={preview.message} sourceLabel={animationSource.label} /></div>
                  <div class="tkr-character-preview-bar">
                    {playback}
                    {activeStance.supported && open !== undefined && /\.anm$/i.test(animationValue.trim()) && <CommandButton command="sprite.openAnimation" aria-label="Open animation">Open animation</CommandButton>}
                  </div>
                </>}
          </section>
        </div>
      </section>
      {/* An enemy never stores movement timing (29.3), so its Appearance has no timing section. */}
      {snapshot.actorType !== "enemy" && <section class="tkr-character-section" aria-label="Movement timing">{timing}</section>}
      {refusedLine}
      <p role="status" aria-live="polite" class="tkr-character-feedback">{refusedDrafts.length > 0 && appearanceDraftFailures.current.get(refusedDrafts[0]!)?.message === feedback ? "" : feedback}</p>
      {createPortal(inspectorContent, characterInspector)}
    </CommandScope>;
  }

  return <CommandScope commands={commands} as="section" class="tkr-sprite-graphics" aria-label={`${snapshot.actorType} sprite graphics`}>
    <header>
      <h2>Sprite graphics</h2>
      <p>{snapshot.actorName || `Untitled ${snapshot.actorType}`} · {snapshot.actorType} file minor {snapshot.minor}. Choose a stance to see its animation and controls; other uses are unknown.</p>
    </header>
    {readOnly && <p role="status">Read-only: {snapshot.readOnly?.message}</p>}
    <div class="tkr-sprite-appearance">
      <nav class="tkr-sprite-stance-list" aria-label={`${snapshot.actorType} stance list`}>
        {stanceGroups.map((group) => <section key={group.id} class="tkr-sprite-stance-group" aria-labelledby={`${formId}-${group.id}-heading`}>
          <h3 id={`${formId}-${group.id}-heading`}>{group.label}</h3>
          {group.note !== null && <p role="note">{group.note}</p>}
          {group.entries.length === 0
            ? <p>No custom stances yet.</p>
            : <ul role="listbox" aria-label={`${group.label} stances`} onKeyDown={moveStanceFocus}>
                {group.entries.map((entry) => <StanceOption key={entry.id} entry={entry} selected={entry.id === activeStanceId} onSelect={(id) => { if (id !== activeStanceId) { setSelectedGroupId(group.id); setSelectedStanceId(id); setPreviewFrame(0); } }} />)}
              </ul>}
        </section>)}
        <form class="tkr-sprite-new-stance" onSubmit={(event) => { event.preventDefault(); setNewStanceName(newStanceInput.current?.value ?? ""); commands.execute("sprite.createCustomStance"); }}>
          <label for={`${formId}-new-stance`}>New custom stance name
            <input ref={newStanceInput} id={`${formId}-new-stance`} name="stance-name" value={newStanceName} maxLength={128} disabled={disabled || !spriteCustomSupported(snapshot.actorType, snapshot.minor)} onInput={(event) => setNewStanceName(event.currentTarget.value)} />
          </label>
          <CommandButton command="sprite.createCustomStance">Add custom stance</CommandButton>
        </form>
      </nav>
      <div class="tkr-sprite-stance-detail-outlet">
        <div class="tkr-sprite-stance-detail">
          {allStanceEntries.length === 0
            ? <p role="status">This file has no stance slots.</p>
            : stanceGroups.map((group) => <fieldset key={group.id} hidden={activeStance?.group !== group.id} disabled={disabled || !group.supported}>
                <legend>{stanceGroupLegend(group.id)}</legend>
                {group.note !== null && <p role="note">{group.note}</p>}
                {group.entries.map((entry) => stanceField(entry, entry.id === activeStanceId))}
              </fieldset>)}
          {wizard}
          {timing}
          <fieldset disabled={disabled || snapshot.graphicsUnavailable !== null}>
            <legend>Collision and activation bases</legend>
            {snapshot.graphicsUnavailable !== null && <p role="status">{snapshot.graphicsUnavailable}</p>}
            {snapshot.graphicsUnavailable === null && <>
              <p>Coordinates are whole pixels from the sprite origin (bottom-centre, 0, 0). Collision stops sprite movement; activation marks the interaction area.</p>
              <div role="group" aria-label="Choose a polygon to edit">
                <CommandButton command="sprite.selectCollisionBase" aria-pressed={selectedBase === 0}>Collision polygon</CommandButton>
                <CommandButton command="sprite.selectActivationBase" aria-pressed={selectedBase === 1}>Activation polygon</CommandButton>
              </div>
              {baseCanvasElement}
              {pointTable}
              {shapeTools}
            </>}
          </fieldset>
          {conflictBlock}
          {snapshot.saveError !== null && <p role="alert">{snapshot.saveError.message}</p>}
          <CommandButton command="sprite.saveGraphics" data-editor-save="true">{snapshot.saving ? "Saving…" : "Save"}</CommandButton>
          {refusedLine}
          <p role="status" aria-live="polite">{(refusedDrafts.length > 0 && appearanceDraftFailures.current.get(refusedDrafts[0]!)?.message === feedback ? "" : feedback) || saveState.note(snapshot.dirty ? "Unsaved sprite changes." : "All sprite changes saved.")}</p>
        </div>
      </div>
    </div>
  </CommandScope>;
}

const DEFAULT_SMALL = [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 0 }, { x: -15, y: 0 }];
const DEFAULT_LARGE = [{ x: -24, y: -24 }, { x: 24, y: -24 }, { x: 24, y: 0 }, { x: -24, y: 0 }];
const DEFAULT_SMALL_ACTIVATION = [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 4 }, { x: -20, y: 4 }];
const DEFAULT_LARGE_ACTIVATION = [{ x: -30, y: -30 }, { x: 30, y: -30 }, { x: 30, y: 10 }, { x: -30, y: 10 }];
const ISO_DIAMOND = [{ x: 0, y: -30 }, { x: 15, y: -15 }, { x: 0, y: 0 }, { x: -15, y: -15 }];
const ISO_ACTIVATION = [{ x: 0, y: -38 }, { x: 24, y: -20 }, { x: 0, y: 8 }, { x: -24, y: -20 }];
