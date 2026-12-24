import { foldPath, readTileset, type Colorref } from "@tk-reawakened/core";
import { whileFieldsWait } from "./field-drafts.tsx";
import {
    BOARD_GUIDE_GROUPS,
    BOARD_REGION_FILTERS,
    BOARD_TOOLS,
    DEFAULT_EDITOR_PREFERENCES,
    ZOOM_STEPS,
    autotileSourceForTile,
    normalizeAutotileSource,
    boardTileAt,
    cellOnBoard,
    createBoardEditor,
    createDocumentIdentity,
    createEditTracker,
    referencePath,
    boardArtworkTarget,
    stampFromBitmap,
    tileBasePoint,
    shadeKeyAction,
    tileSourceOf,
    zoomOf,
    type ApplyResult,
    type BoardObjectKind,
    type BoardEditor,
    type BoardEditorState,
    type BoardPicture,
    type BoardTool,
    type Cell,
    type Brush,
    type ConflictChoice,
    type PendingEdits,
    type SaveFailure,
    type Stamp,
    type BoardPreviewRequest,
    boardExtent,
    encodeScenePng,
    legacyAutotileGaps,
    BOARD_VIEW_COMMANDS,
    BOARD_OUTLINE_COMMANDS,
    boardExitArrivalPoint,
    defineCommands,
    type BoardOutlineCommandContext,
    type BoardViewCommandContext,
    type BoardViewMode,
    type BoardViewTool,
    type ReferenceCreation,
    type BoardArrivalPickOutcome,
    type BoardExitTarget,
    type BoardSettingsAppearance,
} from "@tk-reawakened/editor-model";
import type { Capabilities, ClipboardService, DocumentEdited, ImageExportService } from "@tk-reawakened/platform-services";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { BoardCanvas } from "./board-canvas.tsx";
import { OUTLINE_COMMAND_PART, BoardSceneOutline, boardOutlineCommandContext } from "./board-scene-outline.tsx";
import { BoardLightingView, INITIAL_SHADE_UI, type ShadeUi } from "./board-lighting-view.tsx";
import { useBoardSubmit } from "./use-board-submit.ts";
import { LocalBoardInspector } from "./board-inspector.tsx";
import { BoardTileSelectionView } from "./board-tile-selection-view.tsx";
import { HelpTip } from "./help-tip.tsx";
import { IconGlyph } from "./icon-action.tsx";
import { BoardObjectsView, type BoardObjectsNavigation } from "./board-objects-view.tsx";
import { BoardPropertiesView, type BoardPropertiesNavigation } from "./board-properties-view.tsx";
import type { BoardWorkspacePort } from "./board-workspace-port.ts";
import type { AuditionPanel } from "./board-audition.ts";
import type { BrowserSelection } from "./brush.ts";
import type { CharacterAuthoringViewProps } from "./character-authoring-view.tsx";
import { CommandButton, CommandMenuButton, CommandScope, useEditorCommands, type CommandMenuChecks } from "./command-scope.tsx";
import { DocumentConflictGroup, DocumentReadOnlyNote, DocumentSaveState, type DocumentConflictCommands, reloadReason } from "./document-status.tsx";
import type { BoardPreferencesSource, BoardViewDocument } from "./mount.ts";
import type { TilesetBrowserContext } from "./tileset-browser.tsx";
import type { BoardArtworkVisitContext } from "./source-visit.ts";
import { TilesetBrowser } from "./tileset-browser.tsx";
import { useDocumentSnapshot } from "./use-document.ts";
import { useBoardWorkspace } from "./use-board-workspace.ts";

/** How many views have been given ids (ids must be unique in the page; see `SettingsView`). */
let viewsMade = 0;
const BOARD_WORKSPACE_COMMANDS = defineCommands<BoardViewCommandContext & BoardOutlineCommandContext & {
  readonly canChooseBrush: boolean;
  chooseBrush(): void;
}>([
  ...BOARD_VIEW_COMMANDS.definitions,
  ...BOARD_OUTLINE_COMMANDS.definitions,
  { id: "board.chooseBrush", label: "Choose brush", category: "Edit",
    description: "Open brush picker",
    enabled: (context) => context.canChooseBrush || "Tilesets unavailable", run: (context) => context.chooseBrush() },
]);

/** The cells shown across and down at once in the grid; a larger board scrolls the window with the cursor (ARIA `rowindex`/`colindex` name each cell's place). */
const WINDOW = 16;
/** Crop the compositor's full-board picture exactly as the displayed canvas does, including its padded backdrop. */
function cropCurrentView(
  rgba: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  cameraX: number,
  cameraY: number,
  zoom: number,
  boardWidth: number,
  boardHeight: number,
  width: number,
  height: number,
): Uint8Array {
  const cropped = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const worldY = cameraY + (y + 0.5) / zoom;
    const sourceY = Math.floor((y + 0.5) / zoom);
    for (let x = 0; x < width; x += 1) {
      const target = (y * width + x) * 4;
      cropped[target] = 30;
      cropped[target + 1] = 30;
      cropped[target + 2] = 30;
      cropped[target + 3] = 255;
      const worldX = cameraX + (x + 0.5) / zoom;
      const sourceX = Math.floor((x + 0.5) / zoom);
      if (worldX < 0 || worldY < 0 || worldX >= boardWidth || worldY >= boardHeight
        || sourceX < 0 || sourceY < 0 || sourceX >= sourceWidth || sourceY >= sourceHeight) continue;
      const source = (sourceY * sourceWidth + sourceX) * 4;
      const alpha = rgba[source + 3]!;
      const backgroundAlpha = 255 - alpha;
      cropped[target] = Math.round((rgba[source]! * alpha + 30 * backgroundAlpha) / 255);
      cropped[target + 1] = Math.round((rgba[source + 1]! * alpha + 30 * backgroundAlpha) / 255);
      cropped[target + 2] = Math.round((rgba[source + 2]! * alpha + 30 * backgroundAlpha) / 255);
    }
  }
  return cropped;
}

function boardPngName(path: string): string {
  const fileName = path.split(/[\\/]/).at(-1) ?? "board";
  const stem = fileName.replace(/\.[^.]*$/, "") || "board";
  return `${stem}.png`;
}

interface BoardConflictCommandContext {
  readonly canReview: boolean;
  readonly canKeep: boolean;
  readonly canReload: true | string;
  readonly canCancel: boolean;
  review(): void;
  keep(): void;
  reload(): void;
  cancel(): void;
}

const BOARD_CONFLICT_COMMANDS = defineCommands<BoardConflictCommandContext>([
  { id: "board.reviewConflict", label: "Review conflict", description: "Show the choices for a board that changed on disk while it had unsaved edits.", category: "File",
    enabled: (context) => context.canReview || "There is no dismissed conflict to review.", run: (context) => context.review() },
  { id: "board.keepMine", label: "Keep my version", description: "Answer the disk conflict with the board in this editor. The version on disk is not read.", category: "File",
    enabled: (context) => context.canKeep || "This conflict cannot be answered now.", run: (context) => context.keep() },
  { id: "board.useDisk", label: "Use the version on disk", description: "Replace the board in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canReload, run: (context) => context.reload() },
  { id: "board.cancelConflict", label: "Cancel", description: "Hide the conflict choices. Both versions stay as they are.", category: "File",
    enabled: (context) => context.canCancel || "The conflict is already being answered.", run: (context) => context.cancel() },
]);

/** The conflict group's four commands, as the shared status markup needs them by role. */
const BOARD_CONFLICT_COMMAND_IDS: DocumentConflictCommands = {
  review: "board.reviewConflict",
  keep: "board.keepMine",
  reload: "board.useDisk",
  cancel: "board.cancelConflict",
};

export interface BoardViewProps {
  readonly doc: BoardViewDocument;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly browser?: TilesetBrowserContext;
  readonly preferences?: BoardPreferencesSource;
  readonly navigation?: BoardPropertiesNavigation & Pick<CharacterAuthoringViewProps, "pickAsset"> & {
    readonly referenceCreation?: ReferenceCreation;
    readonly describeBoard?: BoardObjectsNavigation["describeBoard"];
    readonly pickArrival?: BoardObjectsNavigation["pickArrival"];
  };
  /** The host's request channel for picking an exit arrival on this board (story 30.5). */
  readonly onArrivalPickReady?: (handler: (() => Promise<BoardArrivalPickOutcome>) | null) => void;
  readonly pendingEdits: PendingEdits;
  readonly imageExport?: ImageExportService;
  /** The host's system clipboard; without it copy, cut and paste say so and change nothing. */
  readonly clipboard?: ClipboardService;
  /** The board's background-music audition; without it the properties panel offers no audition. */
  readonly audition?: AuditionPanel;
  readonly workspace?: BoardWorkspacePort;
}

const TOOL_LABELS: Readonly<Record<BoardTool, { readonly label: string; readonly key: string }>> = {
  draw: { label: "Draw", key: "D" },
  select: { label: "Select", key: "S" },
  flood: { label: "Flood fill", key: "F" },
  erase: { label: "Erase", key: "E" },
  rectangle: { label: "Rectangle", key: "R" },
  dropper: { label: "Dropper", key: "I" },
  scroll: { label: "Scroll", key: "H" },
  zoom: { label: "Zoom", key: "Z" },
};


/** The text on a cell: the tile's own name without its folder, `·` for the empty cell. */
function cellText(tile: string | null): string {
  return tile === null || tile === "" ? "·" : tile;
}

/** Count exact placements on this board, retaining only a bounded row-major prefix for display. */
const BOARD_ARTWORK_PLACEMENT_DISPLAY_LIMIT = 100;

function boardArtworkPlacements(
  board: Parameters<typeof boardTileAt>[0],
  layout: Parameters<typeof referencePath>[0],
  targetFile: string,
  targetTile: number | null,
  selection: BoardEditorState["selection"],
): BoardArtworkVisitContext["knownPlacements"] {
  const targetPath = foldPath(referencePath(layout, "tiles", targetFile));
  const entries: BoardArtworkVisitContext["knownPlacements"]["entries"][number][] = [];
  const matchesByReference = new Map<string, boolean>();
  let count = 0;
  for (let layer = 0; layer < board.layers; layer += 1) {
    for (let y = 0; y < board.grid.height; y += 1) {
      for (let x = 0; x < board.grid.width; x += 1) {
        const reference = boardTileAt(board, layer, x, y);
        if (reference === null || reference === "") continue;
        let matches = matchesByReference.get(reference);
        if (matches === undefined) {
          const source = tileSourceOf(reference);
          matches = source !== null
            && source.index === targetTile
            && foldPath(referencePath(layout, "tiles", source.file)) === targetPath;
          matchesByReference.set(reference, matches);
        }
        if (!matches) continue;
        count += 1;
        if (entries.length >= BOARD_ARTWORK_PLACEMENT_DISPLAY_LIMIT) continue;
        entries.push({
          x,
          y,
          layer,
          selected: selection?.layer === layer
            && x >= selection.rect.x0 && x <= selection.rect.x1
            && y >= selection.rect.y0 && y <= selection.rect.y1,
        });
      }
    }
  }
  return { count, entries };
}

function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA" || target.isContentEditable);
}

/** The board view whose press of Space is still held and may repeat; `null` once that press has answered a pick. */
let spaceOwner: object | null = null;

/** The four clipboard and select-all keys that reach the board from controls that are not text fields. */
const CLIPBOARD_KEYS: ReadonlySet<string> = new Set(["a", "c", "v", "x"]);

/** The input types that take typed text, where Ctrl+A, Ctrl+C, Ctrl+X and Ctrl+V belong to the field, not the board. */
const TEXT_INPUTS: ReadonlySet<string> = new Set(["text", "search", "url", "tel", "email", "password", "number", "date", "datetime-local", "month", "week", "time"]);

/**
 * Whether a control takes typed text. Only the clipboard and select-all keys are handed to the board from other controls
 * (a checkbox, radio, range, colour or a `<select>`); every other key keeps the strict `typing` guard, so a focused control
 * never deletes cells or switches tools.
 */
function textEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === "TEXTAREA") return true;
  return target instanceof HTMLInputElement && (target.type === "" || TEXT_INPUTS.has(target.type));
}

/** The brush the retained selection makes: a tile or animation, or a loaded tile bitmap stamp. */
function brushFor(selection: BrowserSelection | null, stamp: { readonly path: string; readonly value: Stamp } | null): Brush | null {
  if (selection === null) return null;
  if (selection.boardTile !== null) return { kind: "tile", tile: selection.boardTile, label: selection.label };
  if (selection.kind === "bitmaps" && stamp !== null && stamp.path === selection.path) return { kind: "stamp", stamp: stamp.value };
  return null;
}

/**
 * The board view (stories 12.1, 12.2 and 12.10): the engine's picture of the board on a canvas that pans and zooms, the
 * tile tools (Draw, Select, Flood fill, Erase, Rectangle, Dropper, Scroll, Zoom), layer visibility, undo and redo, a tile
 * grid, a tile field, and the retained brush of the shared tileset browser. Choosing a brush, selecting, panning, zooming
 * and showing or hiding layers change no document; only a finished tile gesture is an edit, and one gesture is one edit.
 * Every action is reachable from the keyboard: the grid is one tab stop that moves with the arrow keys, Space applies the
 * tool at the cell, Enter goes to the tile field, and the tools have single-key shortcuts.
 * Only classes and ARIA attributes are used, never a `style` attribute (ADR 0025 decision 6).
 */
export function BoardView({ doc, capabilities, onEdited, browser, preferences, navigation, onArrivalPickReady, pendingEdits, clipboard, audition, imageExport, workspace }: BoardViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const importAsScene = doc.importAsScene;
  const assetRevision = useContext(AssetRefreshContext);
  const [publicationRevision, setPublicationRevision] = useState(0);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-board-${viewsMade}`;
  });
  const [, setDraft] = useState("");
  const draftRef = useRef("");
  /** The cell whose tile field holds text that has been typed but not sent to be painted; `null` when there is none. */
  const unpainted = useRef<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [artworkError, setArtworkError] = useState<string | null>(null);
  const [picture, setPicture] = useState<BoardPicture | null>(null);
  const [savePending, setSavePending] = useState(false);
  const [importPending, setImportPending] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  /** Why the last save wrote nothing: a field holds text the board cannot store. */
  const [held, setHeld] = useState<string | null>(null);
  useEffect(() => { if (!pendingEdits.holdsDraft()) setHeld(null); }, [snapshot.revision]);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [autotileMarks, setAutotileMarks] = useState<readonly string[]>(browser?.session.getSnapshot().autotileMarks ?? []);
  const [brushSelection, setBrushSelection] = useState<BrowserSelection | null>(() => browser?.session.getSnapshot().selection ?? null);
  const [autoTiling, setAutoTiling] = useState(false);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [stamp, setStamp] = useState<{ readonly path: string; readonly value: Stamp } | null>(null);
  const [stampError, setStampError] = useState<string | null>(null);
  const [historyNote, setHistoryNote] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState<"view" | "board">("view");
  const [exportSprites, setExportSprites] = useState(true);
  const [exportImages, setExportImages] = useState(true);
  const [exportShading, setExportShading] = useState(true);
  const [exportLighting, setExportLighting] = useState(true);
  const [exportPending, setExportPending] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exportBytes, setExportBytes] = useState<Uint8Array | null>(null);
  const [exportFileName, setExportFileName] = useState<string | null>(null);
  const exportGeneration = useRef(0);
  const exportDialog = useRef<HTMLDialogElement>(null);
  const [moveBy, setMoveBy] = useState({ columns: "1", rows: "0" });
  const latestMoveBy = useRef(moveBy);
  latestMoveBy.current = moveBy;
  const [pickingStart, setPickingStart] = useState(false);
  const startRevision = useRef<number | null>(null);
  const [startMessage, setStartMessage] = useState<string | null>(null);
  const [arrivalPicking, setArrivalPicking] = useState(false);
  const arrivalResolve = useRef<((outcome: BoardArrivalPickOutcome) => void) | null>(null);
  const finishArrival = (outcome: BoardArrivalPickOutcome): void => {
    const resolve = arrivalResolve.current;
    arrivalResolve.current = null;
    setArrivalPicking(false);
    resolve?.(outcome);
  };
  useEffect(() => {
    onArrivalPickReady?.(() => new Promise<BoardArrivalPickOutcome>((resolve) => {
      arrivalResolve.current?.({ picked: false, message: "Earlier pick cancelled" });
      arrivalResolve.current = resolve;
      setArrivalPicking(true);
    }));
    return () => {
      onArrivalPickReady?.(null);
      arrivalResolve.current?.({ picked: false, message: "Destination board closed" });
      arrivalResolve.current = null;
    };
  }, [onArrivalPickReady]);
  const chooseArrivalCell = (cell: Cell): void => {
    const target: BoardExitTarget = { path: doc.identity.path, coordType: snapshot.coordType, sizeX: snapshot.sizeX, sizeY: snapshot.sizeY, layers: snapshot.layers };
    const point = boardExitArrivalPoint(target, cell);
    finishArrival({ picked: true, target, x: point.x, y: point.y, layer: state.layer + 1 });
  };
  const [colourPicker, setColourPicker] = useState<((colour: Colorref) => void) | null>(null);
  const bounds = useMemo(() => {
    type Bound = Extract<BoardPicture, { readonly ok: true }>["objectBounds"][number];
    const byFamily = { sprites: new Map<number, Bound>(), images: new Map<number, Bound>() };
    if (picture?.ok) for (const bound of picture.objectBounds) byFamily[bound.kind].set(bound.index, bound);
    return byFamily;
  }, [picture]);
  const boundsRef = useRef(bounds);
  const lightsOn = useRef(false);
  boundsRef.current = bounds;
  const [canvasEdits] = useState(() => createEditTracker());
  useEffect(() => pendingEdits.register(canvasEdits), [pendingEdits]);
  const tileField = useRef<HTMLInputElement>(null);
  /** The cell's tile field is closed until it is asked for: the canvas is where tiles are read and painted. */
  const [tileEntry, setTileEntry] = useState(false);
  const tileEntryOpener = useRef<HTMLElement | null>(null);
  const focusTileField = useRef(false);
  const [startEdit] = useState(() => createEditTracker());
  useEffect(() => pendingEdits.register(startEdit), [pendingEdits]);
  const grid = useRef<HTMLDivElement>(null);
  const browserRoot = useRef<HTMLDivElement>(null);
  const brushReturnFocus = useRef<HTMLElement | null>(null);
  const focusCell = useRef(false);
  const [, setPreferenceRevision] = useState(0);
  useEffect(() => preferences?.subscribe(() => setPreferenceRevision((value) => value + 1)) ?? undefined, [preferences]);
  // Shift decides what an autotile stroke reshapes, so the note about it follows the key, wherever the pointer is.
  useEffect(() => {
    const track = (event: KeyboardEvent | PointerEvent): void => setShiftHeld(event.shiftKey);
    const release = (): void => setShiftHeld(false);
    window.addEventListener("keydown", track);
    window.addEventListener("keyup", track);
    window.addEventListener("pointermove", track);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", track);
      window.removeEventListener("keyup", track);
      window.removeEventListener("pointermove", track);
      window.removeEventListener("blur", release);
    };
  }, []);

  const markedSources = useMemo(() => new Set(autotileMarks.map((path) => path.replaceAll("/", "\\"))), [autotileMarks]);
  const latest = useRef({ snapshot, brush: null as Brush | null, preferences, browser, doc, onEdited, autoTiling, markedSources });
  const brush = brushFor(brushSelection, stamp);
  const autotileBrushSource = brush?.kind === "tile" ? autotileSourceForTile(brush.tile, markedSources) : null;
  latest.current = { snapshot, brush, preferences, browser, doc, onEdited, autoTiling, markedSources };

  /** Apply a command and tell the host about the edit, once, as the one place that does. A host that answers at once is answered at once. */
  const applyAndReport = (
    command: Parameters<BoardViewDocument["apply"]>[0],
    options?: Parameters<BoardViewDocument["apply"]>[1],
  ): ApplyResult | Promise<ApplyResult> => {
    const { doc: document, onEdited: report } = latest.current;
    const finish = canvasEdits.begin();
    const settle = (result: ApplyResult): ApplyResult => {
      finish();
      if (result.ok) {
        const edit = document.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        report({ document: document.identity.key, editId: result.editId, label: edit?.label ?? "Edit the board" });
      }
      return result;
    };
    try {
      const result = document.apply(command, options);
      return result instanceof Promise ? result.then(settle, (error: unknown) => { finish(); throw error; }) : settle(result);
    } catch (error) {
      finish();
      return { ok: false, rejection: { reason: "invalid", message: error instanceof Error ? error.message : String(error) } };
    }
  };
  const setPlayerStart = async (column: number, row: number, layer: number, revision?: number): Promise<boolean> => {
    const current = latest.current.doc.getSnapshot();
    if (
      !Number.isInteger(column) || !Number.isInteger(row) || !Number.isInteger(layer)
      || column < 1 || column > current.grid.width
      || row < 1 || row > current.grid.height
      || layer < 1 || layer > current.layers || !cellOnBoard(current, column - 1, row - 1)
    ) {
      setStartMessage("Start outside board");
      return false;
    }
    const end = startEdit.begin();
    try {
      const point = tileBasePoint(current, { x: column - 1, y: row - 1 });
      let result: ApplyResult;
      try {
        result = await Promise.resolve(applyAndReport({
          type: "set-board-fields",
          fields: { properties: { ...current.properties, start: { x: point.x, y: point.y, layer } } },
        }, { expectedRevision: revision ?? current.revision }));
      } catch (error) {
        setStartMessage(error instanceof Error ? error.message : String(error));
        return false;
      }
      if (result.ok) {
        setPickingStart(false);
        startRevision.current = null;
        setStartMessage(null);
        return true;
      }
      setStartMessage(result.rejection.message);
      return false;
    } finally {
      end();
    }
  };

  const [editor] = useState<BoardEditor>(() =>
    createBoardEditor({
      board: () => latest.current.doc.getSnapshot(),
      apply: (command) => applyAndReport(command, command.type === "set-board-fields" && workspace !== undefined
        ? { expectedRevision: latest.current.doc.getSnapshot().revision } : undefined),
      brush: () => latest.current.brush,
      // Read from the source when the gesture happens, so a preference changed since the last render is the one used.
      preferences: () => latest.current.preferences?.get() ?? DEFAULT_EDITOR_PREFERENCES,
      ...(clipboard === undefined ? {} : { clipboard }),
      autotileEnabled: () => latest.current.autoTiling,
      markedAutotileSources: () => latest.current.markedSources,
      lightsActive: () => lightsOn.current,
      objectBounds: (kind, index) => kind === "sprites" || kind === "images" ? boundsRef.current[kind].get(index) ?? null : null,
      pickTile: (tile) => {
        const source = tileSourceOf(tile);
        const context = latest.current.browser;
        if (source === null || context === undefined) return false;
        const selection = context.session.getSnapshot().selection;
        const previousSource = selection?.boardTile == null ? null : tileSourceOf(selection.boardTile);
        const normalizedSource = normalizeAutotileSource(source.file);
        const sameSource = previousSource !== null && normalizeAutotileSource(previousSource.file) === normalizedSource;
        const picked = {
          kind: "tiles" as const,
          path: referencePath(context.layout, "tiles", source.file),
          reference: tile,
          label: source.label,
          boardTile: tile,
          ...(sameSource && selection?.autotileTileCount !== undefined ? { autotileTileCount: selection.autotileTileCount } : {}),
          // The shared browser's selection says whether it is a stamp; a tile is not one.
          stamp: null,
        };
        // Only enrich this exact pick: a new explicit choice may have the same tile reference.
        context.session.update({ selection: picked });
        if (picked.autotileTileCount === undefined) {
          void context.fs.read(picked.path).then((result) => {
            if (!result.ok || context.session.getSnapshot().selection !== picked) return;
            const parsed = readTileset(result.value, picked.path);
            if (!parsed.ok) return;
            context.session.update({ selection: { ...picked, autotileTileCount: parsed.value.tiles.length } }, "selection-metadata");
          });
        }
        return true;
      },
    }),
  );
  const [editorSource] = useState(() => ({ getSnapshot: () => editor.getState(), subscribe: (listener: () => void) => editor.subscribe(listener) }));
  const state: BoardEditorState = useDocumentSnapshot(editorSource);
  const objectMode = useRef<Exclude<BoardEditorState["mode"], "tiles">>("vectors");
  if (state.mode !== "tiles") objectMode.current = state.mode;
  const chooseStart = (revision: number): void => {
    if (latest.current.doc.getSnapshot().readOnly !== null) return;
    editor.pointerCancel();
    setColourPicker(null);
    startRevision.current = revision;
    setPickingStart(true);
    setStartMessage(null);
  };
  const chooseColour = (accept: (colour: Colorref) => void): void => {
    editor.pointerCancel();
    setPickingStart(false);
    setColourPicker(() => accept);
  };
  const inspector = useBoardWorkspace({
    port: workspace, editor, state, objectMode: objectMode.current, snapshot, colourPicking: colourPicker !== null,
    getSnapshot: () => latest.current.doc.getSnapshot(), chooseStart, chooseColour,
    tileOffset: moveBy,
    setTileOffset: (columns, rows) => setMoveBy({ columns, rows }),
    moveTiles: (copy) => editor.moveSelectionBy(Number(latestMoveBy.current.columns), Number(latestMoveBy.current.rows), copy),
    eraseTiles: () => editor.eraseSelection(),
  });

  useEffect(() => {
    if (browser === undefined) return;
    const state = browser.session.getSnapshot();
    setBrushSelection(state.selection);
    setAutotileMarks(state.autotileMarks);
    return browser.session.subscribe((patch) => {
      const current = browser.session.getSnapshot();
      if (patch.some((change) => change.field === "selection")) setBrushSelection(current.selection);
      if (patch.some((change) => change.field === "autotileMarks")) setAutotileMarks(current.autotileMarks);
    });
  }, [browser]);
  useLayoutEffect(() => {
    editor.sync();
    return doc.subscribe(() => editor.sync());
  }, [doc, editor]);
  useEffect(() => { setColourPicker(null); setPickingStart(false); }, [state.mode, state.objectSelection?.index]);

  // A tile bitmap chosen in the browser is read once, and becomes the stamp whole-grid Draw places.
  useEffect(() => {
    setStampError(null);
    const selection = brushSelection;
    if (browser === undefined || selection === null || selection.boardTile !== null || selection.kind !== "bitmaps" || !/\.tbm$/i.test(selection.path)) return;
    let current = true;
    void browser.fs.read(selection.path).then((read) => {
      if (!current) return;
      if (!read.ok) return setStampError(`Brush file unreadable · ${selection.path} · ${read.error.message}`);
      const parsed = stampFromBitmap(read.value, selection.path, selection.label);
      if (!parsed.ok) return setStampError(`Unsupported tile bitmap · ${selection.path} · ${parsed.error.message}`);
      setStamp({ path: selection.path, value: parsed.value });
    });
    return () => { current = false; };
  }, [browser, brushSelection]);

  const { grid: size, layers } = snapshot;
  const readOnly = snapshot.readOnly !== null;
  const [shadeUi, setShadeUi] = useState<ShadeUi>(INITIAL_SHADE_UI);
  lightsOn.current = shadeUi.mode === "lighting";
  /** The appearance being typed in Board settings, previewed on this canvas; `null` shows the board as stored. */
  const [settingsPreview, setSettingsPreview] = useState<BoardSettingsAppearance | null>(null);
  const [cutAsk, setCutAsk] = useState<{ readonly family: BoardObjectKind; readonly count: number; readonly answer: (confirmed: boolean) => void } | null>(null);
  const cutDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = cutDialog.current;
    if (element !== null && !element.open) element.showModal();
  }, [cutAsk]);
  useEffect(() => {
    const element = exportDialog.current;
    if (element === null) return;
    if (exportOpen && !element.open) element.showModal();
    else if (!exportOpen && element.open) element.close();
  }, [exportOpen]);
  /** Cutting objects renumbers the later stored slots, so it asks first (the answer is "no" when the question is dismissed). */
  const askCut = (removal: { readonly family: BoardObjectKind; readonly count: number }): Promise<boolean> =>
    new Promise((answer) => setCutAsk({ ...removal, answer }));
  const shadeSubmit = useBoardSubmit(doc, onEdited, pendingEdits, "Edit lights and shading");
  const [shadeCorner, setShadeCorner] = useState<Cell | null>(null);
  // Choosing another editing mode hands the pointer back to it: shading and lights never silently outlast the mode that started them.
  useEffect(() => {
    setShadeCorner(null);
    setShadeUi((current) => current.mode === "off" ? current : { ...current, mode: "off" });
  }, [state.mode]);
  /** Space on a cell in the Shading mode: the keyboard way to do what the pointer does. */
  const shadeKey = (cell: Cell, shift: boolean): void => {
    const action = shadeKeyAction(snapshot, shadeUi.tool, cell, shadeUi.brush, shadeCorner, shift);
    shadeSubmit.clearMessage();
    if (action.kind === "brush") setShadeUi({ ...shadeUi, brush: action.shade });
    else if (action.kind === "corner") { setShadeCorner(action.cell); shadeSubmit.setMessage(action.message); }
    else if (action.kind === "refuse") { setShadeCorner(null); shadeSubmit.setMessage(action.message); }
    else { setShadeCorner(null); void shadeSubmit.submit({ type: "set-shade-cells", cells: action.cells }); }
  };
  const conflict = snapshot.conflict;
  const currentLayer = Math.min(state.layer, Math.max(0, layers - 1));
  const x = Math.min(state.cursor.x, Math.max(0, size.width - 1));
  const y = Math.min(state.cursor.y, Math.max(0, size.height - 1));
  const tile = boardTileAt(snapshot, currentLayer, x, y);
  // With a selection on this layer the cursor does not matter, so moving it does not rescan the selected cells.
  const selected = state.selection?.layer === currentLayer;
  const cursorX = selected ? 0 : x;
  const cursorY = selected ? 0 : y;
  const artwork = useMemo(() => boardArtworkTarget(snapshot, currentLayer, { x: cursorX, y: cursorY }, state.selection), [snapshot, currentLayer, cursorX, cursorY, state.selection]);

  const artworkVisitContext = useMemo<Omit<BoardArtworkVisitContext, "knownPlacements"> | null>(() => {
    if (!artwork.ok) return null;
    const selection = selected ? state.selection!.rect : null;
    const focus = artwork.focus;
    const neighbours: BoardArtworkVisitContext["neighbours"][number][] = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const neighbourX = focus.x + dx;
        const neighbourY = focus.y + dy;
        if (neighbourX < 0 || neighbourY < 0 || neighbourX >= size.width || neighbourY >= size.height) continue;
        neighbours.push({
          x: neighbourX,
          y: neighbourY,
          reference: boardTileAt(snapshot, currentLayer, neighbourX, neighbourY),
          selected: selection !== null && neighbourX >= selection.x0 && neighbourX <= selection.x1 && neighbourY >= selection.y0 && neighbourY <= selection.y1,
        });
      }
    }
    return {
      boardPath: doc.identity.path,
      layer: currentLayer,
      tileLabel: artwork.label,
      focus,
      selection,
      neighbours,
    };
  }, [artwork, selected, state.selection, x, y, size.width, size.height, doc.identity.path, snapshot, currentLayer]);
  const artworkRefusal = browser?.openSource === undefined ? "This editor cannot open artwork from a board"
    : state.mode !== "tiles" ? "Switch to Tiles mode"
    : !artwork.ok ? artwork.reason
    : /\.tan$/i.test(artwork.file) && browser.editsAnimatedTiles !== true ? "Animated tiles have no editor here" : null;
  // The appearance being typed previews on this canvas; the board's own bytes and history are untouched.
  const request = { ...editor.pictureRequest(), ...(settingsPreview === null ? {} : { settings: settingsPreview }), ...(shadeUi.showShading ? {} : { showShading: false }), ...(shadeUi.showLighting ? {} : { showLighting: false }) };
  const requestKey = JSON.stringify(request);

  // Update the field before keyboard focus can start editing the newly selected cell.
  const cellKey = `${currentLayer}:${x}:${y}`;
  useLayoutEffect(() => {
    // The cell's own tile can change under text that is still being typed; that text is newer, so it stays.
    if (unpainted.current !== cellKey) {
      unpainted.current = null;
      draftRef.current = tile ?? "";
      setDraft(draftRef.current);
    }
    setRefusal(null);
    setArtworkError(null);
  }, [cellKey, tile]);

  useEffect(() => {
    if (conflict === null) setDismissed(false);
  }, [conflict]);

  // The picture is the document's own composition of the board as it is now; a newer change replaces an older answer.
  useEffect(() => {
    let current = true;
    void doc.preview(request).then(
      (next) => { if (current) setPicture(next); },
      (error: unknown) => { if (current) setPicture({ ok: false, message: error instanceof Error ? error.message : String(error) }); },
    );
    return () => { current = false; };
  // Object art and visual board data affect composition; region-only edits need no asset work.
  }, [doc, snapshot.tileMatrix, snapshot.lut, snapshot.shadeLayers, snapshot.lights, snapshot.sprites, snapshot.images, snapshot.properties.backgroundImage, snapshot.properties.backgroundDrawType, snapshot.properties.backgroundColour, snapshot.properties.ambient, settingsPreview, requestKey, assetRevision, publicationRevision]);

  // Keep focus inside the screen-reader grid when navigating it directly.
  useLayoutEffect(() => {
    if (!focusCell.current) return;
    focusCell.current = false;
    grid.current?.querySelector<HTMLElement>(".tkr-board-cell-selected")?.focus();
  });

  /** How many paints the host has not answered yet. */
  const painting = useRef(0);
  const put = (tileToPut = draftRef.current): Promise<boolean> => {
    // While a slow host still has a paint to answer, the tile on screen can be an old one, so only the host can tell.
    if (painting.current === 0 && tileToPut === tile) return Promise.resolve(true);
    painting.current += 1;
    const settled = (): void => { painting.current -= 1; };
    const failed = (message: string): boolean => {
      setRefusal(message);
      return false;
    };
    return Promise.resolve(applyAndReport({ type: "set-tile", layer: currentLayer, x, y, tile: tileToPut })).then(
      (accepted) => {
        settled();
        // The cell has the tile already. That is no refusal, and it keeps the reason of an earlier one.
        if (!accepted.ok && accepted.rejection.reason === "invalid" && accepted.rejection.unchanged === true) return true;
        if (!accepted.ok) return failed(accepted.rejection.message);
        setRefusal(null);
        return true;
      },
      (error: unknown) => { settled(); return failed(error instanceof Error ? error.message : String(error)); },
    );
  };

  const openTileEntry = (): void => {
    const from = document.activeElement;
    tileEntryOpener.current = from instanceof HTMLElement && from.matches(".tkr-board-canvas, .tkr-board-cell") ? from : null;
    focusTileField.current = true;
    setTileEntry(true);
    if (tileEntry) tileField.current?.focus();
  };
  /** Hides the field and gives the keyboard back to the board. */
  const hideTileEntry = (): void => {
    const opener = tileEntryOpener.current;
    const back = opener?.isConnected === true ? opener : tileField.current?.closest(".tkr-board")?.querySelector<HTMLElement>(".tkr-board-canvas");
    // Escape on the board closes the field too, and the keyboard is then already where it belongs.
    if (tileField.current?.closest(".tkr-board-cell-row")?.contains(document.activeElement) === true) back?.focus();
    setTileEntry(false);
  };
  /** Hides the field without painting what was typed. */
  const cancelTileEntry = (): void => {
    unpainted.current = null;
    draftRef.current = tile ?? "";
    // The value goes back first, so that losing the keyboard does not count as an edit.
    if (tileField.current !== null) tileField.current.value = draftRef.current;
    setDraft(draftRef.current);
    setRefusal(null);
    hideTileEntry();
  };
  useLayoutEffect(() => {
    if (!tileEntry || !focusTileField.current) return;
    focusTileField.current = false;
    tileField.current?.focus();
  }, [tileEntry]);
  useEffect(() => { if (state.mode !== "tiles") setTileEntry(false); }, [state.mode]);

  const history = (which: "undo" | "redo"): void => {
    const run = which === "undo" ? doc.undo : doc.redo;
    if (run === undefined) return;
    setHistoryNote(null);
    void Promise.resolve(run.call(doc)).then(
      (result) => { if (!result.ok) setHistoryNote(`Nothing to ${which}`); },
      (error: unknown) => setHistoryNote(error instanceof Error ? error.message : String(error)),
    );
  };
  const canHistory = doc.undo !== undefined && doc.redo !== undefined;

  const resolve = (choice: ConflictChoice): void => {
    setResolving(true);
    setResolveError(null);
    void Promise.resolve()
      .then(async () => {
        // A save follows this choice, so ask the fields first: refused afterwards, the choice would be used up and
        // nothing written.
        if (choice === "keep-local" && capabilities.has("conflictAutoSave")) {
          const settled = await pendingEdits.settle("explicit");
          if (!settled.ok) return { ok: false as const, message: `Not saved: ${settled.message}` };
        }
        return whileFieldsWait(pendingEdits, async () => {
          const answered = await doc.resolveConflict(choice);
          // Text typed against the version being replaced goes with it.
          if (answered.ok && choice === "reload") await pendingEdits.settle("revert");
          return answered;
        });
      })
      .then(async (result) => {
        if (!result.ok) {
          setResolveError(result.message);
          return;
        }
        if (choice === "keep-local" && capabilities.has("conflictAutoSave")) await doc.save().catch(() => undefined);
      })
      .catch((error: unknown) => setResolveError(error instanceof Error ? error.message : String(error)))
      .finally(() => setResolving(false));
  };


  const originX = Math.max(0, Math.min(x - Math.floor(WINDOW / 2), size.width - WINDOW));
  const originY = Math.max(0, Math.min(y - Math.floor(WINDOW / 2), size.height - WINDOW));
  const columns = Math.min(WINDOW, size.width);
  const rows = Math.min(WINDOW, size.height);
  const title = snapshot.layerTitles[currentLayer + 1] ?? "";
  const failure: SaveFailure | null = snapshot.saveError;
  const selection = state.selection;
  const pending = state.pending;
  const zoomPercent = zoomOf(state.viewport) * 100;
  const brushText = brush === null
    ? stampError ?? "No brush"
    : brush.kind === "tile" ? `Brush: ${brush.label}` : `Stamp: ${brush.stamp.name}, ${brush.stamp.width} × ${brush.stamp.height} cells`;
  const boardPreferences = preferences?.get() ?? DEFAULT_EDITOR_PREFERENCES;
  const startMarker = boardPreferences.startLocationDisplay === "every" || (navigation?.initialBoardPath !== undefined && createDocumentIdentity(doc.identity.projectId, navigation.initialBoardPath).key === doc.identity.key) ? snapshot.properties.start : null;
  const previewSettings = useCallback((appearance: BoardSettingsAppearance | null): void => {
    setSettingsPreview((current) => current === appearance ? current : appearance);
  }, []);
  const pick = navigation?.pickAsset;
  const open = navigation?.open;
  const referenceCreation = navigation?.referenceCreation;
  const objectNavigation: BoardObjectsNavigation | undefined = pick === undefined || open === undefined ? undefined : {
    open,
    ...(workspace?.kind === "local" ? { reportNotice: workspace.reportNotice } : {}),
    ...(referenceCreation === undefined ? {} : { referenceCreation }),
    ...(navigation?.describeBoard === undefined ? {} : { describeBoard: navigation.describeBoard }),
    ...(navigation?.pickArrival === undefined ? {} : { pickArrival: navigation.pickArrival }),
    pickAsset: async (kind) => {
      const request = kind === "program" ? { kind: "programs" as const, extensions: [".prg"], field: "program source" }
        : kind === "sprite" ? { kind: "items" as const, extensions: [".itm"], field: "item sprite definition" }
          : { kind: "bitmaps" as const, extensions: [".png", ".bmp", ".jpg", ".jpeg", ".gif", ".tbm"], field: "board image" };
      const outcome = await pick(request);
      return outcome.chosen ? outcome.reference : null;
    },
  };
  const polygonMode = state.mode === "vectors" || state.mode === "programs";
  const cancelBoardExport = (): void => {
    exportGeneration.current += 1;
    setExportOpen(false);
    setExportPending(false);
    setExportBytes(null);
    setExportFileName(null);
    setExportMessage(null);
  };
  const prepareBoardExport = async (): Promise<void> => {
    if (exportPending) return;
    if (imageExport === undefined) {
      setExportMessage("PNG export unavailable");
      return;
    }
    const generation = exportGeneration.current;
    const current = (): boolean => exportGeneration.current === generation;
    setExportPending(true);
    setExportMessage(null);
    setExportBytes(null);
    try {
      await pendingEdits.settle();
      if (!current()) return;
      const zoom = zoomOf(state.viewport);
      const viewWidth = Math.max(1, Math.round(state.viewport.width));
      const viewHeight = Math.max(1, Math.round(state.viewport.height));
      const sourceWidth = Math.max(1, Math.ceil(viewWidth / zoom));
      const sourceHeight = Math.max(1, Math.ceil(viewHeight / zoom));
      const request: BoardPreviewRequest = {
        ...(exportScope === "view" ? {
          ...editor.pictureRequest(),
          camera: { x: state.viewport.x, y: state.viewport.y },
          viewport: { width: sourceWidth, height: sourceHeight },
          preserveComposition: true,
        } : {}),
        showSprites: exportSprites,
        showImages: exportImages,
        showShading: exportShading,
        showLighting: exportLighting,
        purpose: "export",
      };
      const picture = await doc.preview(request);
      if (!current()) return;
      if (!picture.ok) {
        setExportMessage(picture.message);
        return;
      }
      const width = exportScope === "view" ? viewWidth : picture.width;
      const height = exportScope === "view" ? viewHeight : picture.height;
      const extent = boardExtent({ coordType: snapshot.coordType, sizeX: snapshot.sizeX, sizeY: snapshot.sizeY });
      const rgba = exportScope === "view"
        ? cropCurrentView(picture.rgba, picture.width, picture.height, state.viewport.x, state.viewport.y, zoom, extent.width, extent.height, width, height)
        : picture.rgba;
      const bytes = encodeScenePng({ w: width, h: height, rgba });
      if (!current()) return;
      setExportBytes(bytes);
      setExportFileName(boardPngName(doc.identity.path));
      setExportMessage(picture.warnings.length === 0
        ? "PNG is ready to save."
        : `PNG is ready; some assets were omitted: ${picture.warnings.join(" ")}`);
    } catch (error) {
      if (current()) setExportMessage(error instanceof Error ? error.message : "PNG not prepared");
    } finally {
      if (current()) setExportPending(false);
    }
  };
  const downloadBoardExport = async (): Promise<void> => {
    if (exportBytes === null || exportFileName === null) return;
    if (imageExport === undefined) {
      setExportMessage("PNG export unavailable");
      return;
    }
    const generation = exportGeneration.current;
    setExportPending(true);
    setExportMessage(null);
    try {
      const result = await imageExport.saveFile(exportFileName, exportBytes);
      if (exportGeneration.current !== generation) return;
      if (!result.ok) {
        setExportMessage(result.error.message);
        return;
      }
      if (!result.value) {
        setExportMessage("PNG not saved");
        return;
      }
      setExportOpen(false);
      setExportBytes(null);
      setExportFileName(null);
      setExportMessage(imageExport.completion === "saved" ? `Saved · ${exportFileName}` : `Download started · ${exportFileName}`);
    } catch (error) {
      if (exportGeneration.current === generation) setExportMessage(error instanceof Error ? error.message : "PNG not saved");
    } finally {
      if (exportGeneration.current === generation) setExportPending(false);
    }
  };

  const saveBoard = (): void => {
    setSavePending(true);
    void pendingEdits.settle("explicit").then(async (settled) => {
      setHeld(settled.ok ? null : settled.message);
      if (settled.ok) await doc.save();
    }).catch(() => undefined).finally(() => setSavePending(false));
  };
  const importScene = (): void => {
    if (importAsScene === undefined || importPending) return;
    setImportError(null);
    setImportPending(true);
    void pendingEdits.settle("explicit").then(async (settled) => {
      if (!settled.ok) { setImportError(`Not imported: ${settled.message}`); return; }
      const result = await importAsScene.call(doc);
      if (!result.ok) setImportError(result.error.message);
    }).catch(() => setImportError(`Import failed · ${doc.identity.path}`))
      .finally(() => setImportPending(false));
  };
  const sceneControls = useRef<HTMLDivElement>(null);
  const conflictCommands = useEditorCommands(BOARD_CONFLICT_COMMANDS, {
    canReview: conflict !== null && dismissed,
    canKeep: conflict !== null && !dismissed && !resolving && !readOnly,
    canReload: reloadReason({ conflict: conflict, dismissed: dismissed, busy: resolving, canReload: capabilities.has("conflictReload") }),
    canCancel: conflict !== null && !dismissed && !resolving,
    review: () => setDismissed(false),
    keep: () => { void resolve("keep-local"); },
    reload: () => { void resolve("reload"); },
    cancel: () => setDismissed(true),
  });
  const commands = useEditorCommands(BOARD_WORKSPACE_COMMANDS, {
    ...boardOutlineCommandContext(snapshot, state, editor, () => sceneControls.current),
    canChooseBrush: state.mode === "tiles" && browser !== undefined,
    chooseBrush: () => {
      const picker = browserRoot.current;
      if (picker === null) return;
      const active = picker.ownerDocument.activeElement;
      const boardRoot = picker.closest(".tkr-board");
      if (!picker.contains(active)) {
        brushReturnFocus.current = active instanceof HTMLElement && boardRoot?.contains(active)
          ? active : boardRoot?.querySelector<HTMLElement>('[data-command="board.chooseBrush"]') ?? null;
      }
      const source = picker.querySelector<HTMLSelectElement>("select");
      (source !== null && source.options.length > 0 ? source : picker).focus();
    },
    mode: state.mode,
    busy: state.busy,
    readOnly,
    canUndo: snapshot.canUndo && canHistory,
    canRedo: snapshot.canRedo && canHistory,
    hasSelection: state.selection !== null,
    hasObject: state.objectSelection !== null,
    hasPoints: state.pointSelection.length > 0,
    hasPendingPath: state.pending?.kind === "object-path",
    hasBrush: layers > 0 && brushSelection !== null && brushSelection.boardTile !== null,
    // Not only when the board has changed: a field may hold text that this save is to take, and nothing redraws for it.
    canSave: !readOnly && !savePending && !snapshot.saving && conflict === null,
    canExport: imageExport !== undefined,
    exportPending,
    exportReady: exportBytes !== null && exportFileName !== null,
    canImport: importAsScene !== undefined && !importPending,
    canConfirmCut: cutAsk !== null,
    artworkRefusal,
    editArtwork: () => {
      if (!artwork.ok || browser?.openSource === undefined) return;
      setArtworkError(null);
      const context = artworkVisitContext === null ? null : {
        ...artworkVisitContext,
        knownPlacements: boardArtworkPlacements(snapshot, browser.layout, artwork.file, artwork.tile, state.selection),
      };
      void browser.openSource({ path: referencePath(browser.layout, "tiles", artwork.file), tile: artwork.tile, context })
        .then(setArtworkError, (error: unknown) => setArtworkError(error instanceof Error ? error.message : String(error)));
    },
    zoomIndex: state.viewport.zoomIndex,
    maxZoomIndex: ZOOM_STEPS.length - 1,
    hasBackground: snapshot.backgroundImage !== "",
    setMode: (mode: BoardViewMode) => editor.setMode(mode),
    setTool: (tool: BoardViewTool) => editor.setTool(tool),
    undo: () => history("undo"),
    redo: () => history("redo"),
    copy: () => { void editor.copy(); },
    cut: () => { void editor.cut(askCut); },
    paste: () => { void editor.paste(); },
    selectAll: () => editor.selectAll(),
    selectAllPoints: () => editor.selectAllPoints(),
    subdivide: () => { void editor.subdivideObject(); },
    resumePath: () => editor.resumeObjectPath(),
    deletePoints: () => { void editor.deletePoints(); },
    finishPath: (open) => { void editor.finishObjectPath(open); },
    moveSelection: (copy) => { void editor.moveSelectionBy(Number(moveBy.columns), Number(moveBy.rows), copy); },
    eraseSelection: () => { void editor.eraseSelection(); },
    clearSelection: () => editor.cancel(),
    paintBrush: () => { if (brushSelection !== null && brushSelection.boardTile !== null) void put(brushSelection.boardTile); },
    confirmCut: () => { if (cutAsk !== null) { setCutAsk(null); cutAsk.answer(true); } },
    editTile: openTileEntry,
    paintTile: () => {
      const typed = draftRef.current;
      unpainted.current = null;
      void put(typed).then((painted) => {
        // Enter paints and goes back to the board; leaving the field also paints, and the keyboard is already elsewhere.
        // By now the field may show a newer render's tile, so it is only hidden here, never reset to an older one.
        if (painted && document.activeElement === tileField.current && draftRef.current === typed) hideTileEntry();
      });
    },
    zoomIn: () => editor.zoomIn(),
    zoomOut: () => editor.zoomOut(),
    toggleGrid: () => editor.toggleGrid(),
    toggleAutoTiling: () => setAutoTiling((enabled) => !enabled),
    toggleBackground: () => editor.toggleBackground(),
    hiddenObjectTypes: state.hiddenObjectTypes,
    setObjectTypeVisible: editor.setObjectTypeVisible,
    showOnlyCurrent: () => editor.showOnlyCurrent(),
    showAll: () => editor.showAll(),
    save: saveBoard,
    openExport: () => {
      exportGeneration.current += 1;
      setExportMessage(null);
      setExportBytes(null);
      setExportFileName(null);
      setExportOpen(true);
    },
    prepareExport: () => { void prepareBoardExport(); },
    saveExport: () => { void downloadBoardExport(); },
    cancelExport: cancelBoardExport,
    importScene,
    upgrade: (kind) => { doc.runUpgradeCommand?.(kind); },
    ...(workspace === undefined ? {} : { showInspector: () => workspace.reveal(), showSettings: inspector.openSettings }),
    cancel: () => {
      if (shadeCorner !== null) { setShadeCorner(null); shadeSubmit.clearMessage(); }
      else if (colourPicker !== null) setColourPicker(null);
      else if (arrivalPicking) finishArrival({ picked: false, message: "Arrival pick cancelled" });
      else if (pickingStart) { setPickingStart(false); setStartMessage(null); }
      else if (tileEntry && state.pending === null && state.overlap.length === 0) cancelTileEntry();
      else editor.cancel();
    },
    erase: () => { void editor.eraseSelection(); },
  });
  const chooseStartCell = (cell: Cell): void => { void setPlayerStart(cell.x + 1, cell.y + 1, state.layer + 1, startRevision.current ?? undefined); };
  /** This board view, for `spaceOwner`. */
  const spaceView = useRef({});
  const onCellKeyDown = (event: KeyboardEvent, cell: Cell, followGrid: boolean): void => {
    if (event.defaultPrevented) return;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
      case "ArrowUp":
      case "ArrowDown": {
        event.preventDefault();
        const before = editor.getState().cursor;
        editor.moveCursor(event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0,
          event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0);
        if (followGrid && editor.getState().cursor !== before) focusCell.current = true;
        break;
      }
      case "Enter":
        if (state.mode !== "tiles") break;
        event.preventDefault();
        commands.execute("board.editTile");
        break;
      case " ":
        event.preventDefault();
        editor.setCursor(cell);
        // While a pick is waiting, Space answers it as a click would. It never reaches the tool behind the picker.
        // Holding it down answers the pick once; the repeats that follow are not strokes.
        // The pick can also hand the keyboard to another board, where a Space that is still down is not a stroke either.
        if (!event.repeat) spaceOwner = spaceView.current;
        if (spaceOwner !== spaceView.current || colourPicker !== null) break;
        if (pickingStart || arrivalPicking) {
          spaceOwner = null;
          if (!cellOnBoard(snapshot, cell.x, cell.y)) break;
          if (pickingStart) chooseStartCell(cell);
          else chooseArrivalCell(cell);
          break;
        }
        if (shadeUi.mode === "shading") shadeKey(cell, event.shiftKey);
        else void editor.activate({ shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey, alt: event.altKey });
        break;
      case "l":
      case "L":
        if (!event.ctrlKey && !event.metaKey && !event.altKey && browser !== undefined) {
          event.preventDefault();
          commands.execute("board.chooseBrush");
        }
        break;
    }
  };
  const onBoardKeyDown = (event: KeyboardEvent): false | void => {
    if (event.defaultPrevented || (event.target instanceof Element && event.target.closest("dialog[open]") !== null)) return false;
    if (!event.ctrlKey && !event.metaKey && !event.altKey && event.target instanceof Element
      && event.target.closest(".tkr-board-scene-controls") !== null) return false;
    const editing = typing(event.target);
    if (!editing && state.pending?.kind === "object-path" && event.key === "Enter" && !event.altKey) {
      event.preventDefault();
      commands.execute(event.ctrlKey ? "board.finishOpenPath" : "board.finishClosedPath");
      return false;
    }
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (!editing && canHistory && !event.altKey && (key === "z" || key === "y")) {
        event.preventDefault();
        commands.execute(key === "y" || event.shiftKey ? "board.redo" : "board.undo");
        return false;
      }
      if ((event.target instanceof HTMLSelectElement || event.target instanceof HTMLCanvasElement) && !event.altKey && CLIPBOARD_KEYS.has(key)) {
        event.preventDefault();
        commands.execute(({ a: "board.selectAll", c: "board.copy", x: "board.cut", v: "board.paste" } as const)[key as "a" | "c" | "x" | "v"]);
        return false;
      }
      if (editing && (textEntry(event.target) || event.altKey || !CLIPBOARD_KEYS.has(key))) return false;
    } else if (editing) return false;
    if (event.key === "Backspace" && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      commands.execute("board.erase");
      return false;
    }
    if (event.key === "+" && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      commands.execute("board.zoomIn");
      return false;
    }
    return undefined;
  };

  const modes = ["tiles", "vectors", "programs", "sprites", "images"] as const;
  // Story 30.3: the strip's menus. Each item is the registered command; the menus only show its state.
  const modeName = (mode: string): string => mode[0]!.toUpperCase() + mode.slice(1);
  const modeCommand = (mode: string): string => `board.mode${modeName(mode)}`;
  const modeChecks: CommandMenuChecks = {
    role: "radio",
    isChecked: (id) => id === modeCommand(state.mode),
    itemLabel: (id) => modeName(modes.find((mode) => modeCommand(mode) === id) ?? ""),
    itemAttributes: (id) => ({ "data-board-mode": modes.find((mode) => modeCommand(mode) === id) ?? "" }),
  };
  const guideCommands = BOARD_GUIDE_GROUPS.map(({ id, label }) => ({ id, label, command: `board.outline.toggle${OUTLINE_COMMAND_PART[id]}Guides` }));
  const overlayCommands = [...guideCommands.map(({ command }) => command), ...BOARD_REGION_FILTERS.map(({ id }) => id)];
  const overlayChecks: CommandMenuChecks = {
    role: "checkbox",
    isChecked: (id) => {
      const guide = guideCommands.find(({ command }) => command === id);
      if (guide !== undefined) return !state.hiddenGuides.includes(guide.id);
      const filter = BOARD_REGION_FILTERS.find((entry) => entry.id === id);
      return filter !== undefined && !state.hiddenObjectTypes.includes(filter.type);
    },
    itemLabel: (id) => {
      const guide = guideCommands.find(({ command }) => command === id);
      if (guide !== undefined) return guide.label;
      const filter = BOARD_REGION_FILTERS.find((entry) => entry.id === id);
      return filter === undefined ? undefined : filter.label[0] + filter.label.slice(1).toLowerCase();
    },
    headingBefore: (id) => id === guideCommands[0]?.command ? "Guides" : id === BOARD_REGION_FILTERS[0]?.id ? "Regions" : undefined,
  };
  const moreCommands = [
    ...(state.mode === "tiles" ? ["board.editTile", "board.editArtwork"] : []),
    ...(importAsScene === undefined ? [] : ["board.importScene"]),
    ...(doc.runUpgradeCommand === undefined ? [] : ["board.upgradeCoordinates", "board.upgradePixelCoordinates", "board.upgradePreVector"]),
    "board.exportPng",
  ];

  return (
    <CommandScope commands={commands} as="section" class="tkr-board" aria-label="Board" data-board-path={doc.identity.path} onKeyDown={onBoardKeyDown}>
      <div class="tkr-board-workspace">
      <div class="tkr-board-main">
      <DocumentReadOnlyNote prefix="tkr-board" readOnly={snapshot.readOnly} />
      {exportOpen ? (
        <dialog ref={exportDialog} class="tkr-board-export-overlay" aria-labelledby={`${ids}-export-title`}
          onCancel={(event) => { event.preventDefault(); cancelBoardExport(); }}>
          <h2 id={`${ids}-export-title`}>Export board image</h2>
          <fieldset disabled={exportPending}>
            <legend>Image area</legend>
            <label><input type="radio" name={`${ids}-export-scope`} checked={exportScope === "view"}
              onChange={() => { setExportScope("view"); setExportBytes(null); setExportFileName(null); }} />Current view</label>
            <label><input type="radio" name={`${ids}-export-scope`} checked={exportScope === "board"}
              onChange={() => { setExportScope("board"); setExportBytes(null); setExportFileName(null); }} />Whole board</label>
          </fieldset>
          <fieldset disabled={exportPending}>
            <legend>Include content</legend>
            <label><input type="checkbox" checked={exportSprites} onChange={(event) => { setExportSprites(event.currentTarget.checked); setExportBytes(null); setExportFileName(null); }} />Sprites</label>
            <label><input type="checkbox" checked={exportImages} onChange={(event) => { setExportImages(event.currentTarget.checked); setExportBytes(null); setExportFileName(null); }} />Images</label>
            <label><input type="checkbox" checked={exportShading} onChange={(event) => { setExportShading(event.currentTarget.checked); setExportBytes(null); setExportFileName(null); }} />Shading</label>
            <label><input type="checkbox" checked={exportLighting} onChange={(event) => { setExportLighting(event.currentTarget.checked); setExportBytes(null); setExportFileName(null); }} />Lighting</label>
          </fieldset>
          {imageExport === undefined ? <p role="note">PNG export unavailable</p> : null}
          {exportMessage === null ? null : <p class="tkr-board-export-message" role={exportBytes === null ? "alert" : "status"}>{exportMessage}</p>}
          <CommandButton command="board.preparePng">
            {exportPending && exportBytes === null ? "Preparing PNG…" : "Prepare PNG"}
          </CommandButton>
          {exportBytes === null || exportFileName === null ? null : (
            <CommandButton command="board.savePng" />
          )}
          <CommandButton command="board.cancelExport">Cancel</CommandButton>
        </dialog>
      ) : null}
      {exportMessage !== null && !exportOpen ? <p class="tkr-board-export-message" role="status">{exportMessage}</p> : null}
      {importError === null ? null : <p class="tkr-board-error" role="alert">{importError}</p>}
      {held === null ? null : <p class="tkr-board-error" role="alert">Not saved: {held}</p>}
      {conflict === null ? null : (
        <DocumentConflictGroup
          prefix="tkr-board"
          message={conflict.message}
          externalTitle={conflict.externalTitle}
          dismissed={dismissed}
          resolveError={resolveError}
          canReload={capabilities.has("conflictReload")}
          autoSave={capabilities.has("conflictAutoSave")}
          commands={BOARD_CONFLICT_COMMAND_IDS}
          scope={conflictCommands}
        />
      )}
      {pickingStart ? <p class="tkr-board-note" role="status">Choose start cell · Escape cancels</p> : null}
      {arrivalPicking ? <p class="tkr-board-note" role="status">Choose arrival cell · Escape cancels · Not applied yet</p> : null}
      {startMessage === null ? null : <p class="tkr-board-note" role="status">{startMessage}</p>}
      {colourPicker === null ? null : <p class="tkr-board-note" role="status">Choose transparent colour · Escape cancels · Not applied yet</p>}
      {/* Story 30.3: one compact wrapping strip above the canvas. Every control is a registered command. */}
      <div class="tkr-board-controls">
      <CommandMenuButton class="tkr-board-mode-menu" commands={modes.map(modeCommand)} checks={modeChecks}
        label={`Board mode: ${modeName(state.mode)}`} title="Modes (1–5)">
        <span class="tkr-board-mode-current" data-board-mode-current={state.mode}>{modeName(state.mode)}</span>
        <span class="tkr-board-menu-caret" aria-hidden="true">▾</span>
      </CommandMenuButton>
      <div class="tkr-board-toolbar tkr-board-toolbar-tools" role="toolbar" aria-label="Board tools">
        {BOARD_TOOLS.filter((tool) => state.mode === "tiles" || tool === "draw" || tool === "select" || tool === "scroll" || tool === "zoom" || (polygonMode && tool === "rectangle")).map((tool) => (
          <CommandButton
            command={`board.tool${tool[0]!.toUpperCase()}${tool.slice(1)}`}
            display="icon"
            key={tool}
            class={state.tool === tool ? "tkr-board-tool tkr-board-tool-active" : "tkr-board-tool"}
            data-tool={tool}
            aria-pressed={state.tool === tool}
            aria-keyshortcuts={TOOL_LABELS[tool].key}
          />
        ))}
      </div>
      <span>{TOOL_LABELS[state.tool].label}</span>
      {state.mode === "tiles" ? <>
        <span class="tkr-board-brush-state" role={brush === null && stampError !== null ? "alert" : undefined}>{brushText}</span>
        {browser === undefined ? null : <CommandButton command="board.chooseBrush">Choose brush</CommandButton>}
      </> : null}
      <div class="tkr-board-toolbar tkr-board-toolbar-clipboard" role="toolbar" aria-label="Board clipboard">
        <CommandButton command="board.copy" display="icon" class="tkr-board-clipboard-copy" />
        <CommandButton command="board.cut" display="icon" class="tkr-board-clipboard-cut" />
        <CommandButton command="board.paste" display="icon" class="tkr-board-clipboard-paste" />
        <CommandButton command="board.selectAll" display="icon" class="tkr-board-select-all" />
        {polygonMode ? <CommandButton command="board.selectAllPoints" class="tkr-board-select-all-points">Select all points</CommandButton> : null}
      </div>
      <div class="tkr-board-toolbar tkr-board-toolbar-view" role="toolbar" aria-label="Board view">
        {canHistory ? (
          <>
            <CommandButton command="board.undo" display="icon" class="tkr-board-undo" aria-keyshortcuts="Control+Z" />
            <CommandButton command="board.redo" display="icon" class="tkr-board-redo" aria-keyshortcuts="Control+Y" />
          </>
        ) : (
          <span class="tkr-board-host-note">Use this editor's own Undo and Redo.</span>
        )}
        <CommandButton command="board.zoomOut" display="icon" class="tkr-board-zoom-out" />
        <span class="tkr-board-zoom">{zoomPercent}%</span>
        <CommandButton command="board.zoomIn" display="icon" class="tkr-board-zoom-in" />
        <CommandButton command="board.toggleGrid" display="icon" class="tkr-board-grid-toggle" aria-pressed={state.grid} />
        <CommandMenuButton class="tkr-board-overlays" icon="overlays" label="Overlays" commands={overlayCommands} checks={overlayChecks}
          title="View-only overlays" />
      </div>
      {layers > 1 ? (
        <div class="tkr-board-row tkr-board-layer-row">
          <label for={`${ids}-layer`}>Layer</label>
          <select id={`${ids}-layer`} value={String(currentLayer)} onChange={(event) => editor.setLayer(Number(event.currentTarget.value))}>
            {Array.from({ length: layers }, (_, index) => (
              <option key={index} value={String(index)}>
                {index + 1}
                {snapshot.layerTitles[index + 1] ? ` – ${snapshot.layerTitles[index + 1]}` : ""}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div class="tkr-board-toolbar tkr-board-toolbar-board" role="toolbar" aria-label="Board">
        {state.mode === "tiles" ? (
          <CommandButton command="board.toggleAutoTiling" class="tkr-board-autotile-toggle" aria-keyshortcuts="A" aria-pressed={autoTiling}>
            Autotile<span class="tkr-visually-hidden"> (A): {autoTiling ? "on" : "off"}</span>
          </CommandButton>
        ) : null}
        {workspace === undefined ? null : <CommandButton command="board.showSettings" display="icon" class="tkr-board-settings" />}
        <CommandMenuButton class="tkr-board-actions" icon="more" label="More board actions" commands={moreCommands} />
        {workspace === undefined ? null : <CommandButton command="board.showInspector" display="icon" class="tkr-board-open-inspector" />}
      </div>
      </div>
      {state.mode === "tiles" && autoTiling ? <div class="tkr-board-notes">
        <p role="status" class="tkr-board-note tkr-board-autotile-note">
          {!shiftHeld ? "Autotiling · Shift limits set" : state.tool !== "erase" && autotileBrushSource !== null ? "Autotiling · This set only" : "Autotiling · Nothing reshapes"}
        </p>
        {brush?.kind === "tile" && autotileBrushSource === null
          ? <p class="tkr-board-note tkr-board-autotile-note" role="note">Not autotile set · Paints ordinary tile</p>
          : null}
        {brush?.kind === "tile" && autotileBrushSource !== null && (/\.iso\d+$/i.test(brush.tile) !== ((snapshot.coordType & 3) !== 0))
          ? <p class="tkr-board-note tkr-board-autotile-note" role="note">{/\.iso\d+$/i.test(brush.tile) ? "Isometric" : "Square"} set · {(snapshot.coordType & 3) !== 0 ? "Isometric" : "Square"} board</p>
          : null}
        {brush?.kind === "tile" && autotileBrushSource !== null && brushSelection?.autotileTileCount !== undefined && legacyAutotileGaps(brushSelection.autotileTileCount).length > 0
          ? <p class="tkr-board-note tkr-board-autotile-note" role="note">Gaps will show · Missing shapes {legacyAutotileGaps(brushSelection.autotileTileCount).join(", ")}</p>
          : null}
      </div> : null}
      {cutAsk === null ? null : (
        <dialog ref={cutDialog} aria-labelledby={`${ids}-cut-title`} onClose={() => { cutAsk.answer(false); setCutAsk(null); }}>
          <h2 id={`${ids}-cut-title`}>Cut {cutAsk.count} {cutAsk.family}?</h2>
          <p>Later {cutAsk.family} renumber.</p>
          <p>Undo reverses this.</p>
          <form method="dialog">
            <button type="submit" value="cancel" autofocus>Cancel</button>
            <CommandButton command="board.confirmCut" class="tkr-board-cut-confirm">Cut and renumber</CommandButton>
          </form>
        </dialog>
      )}
      {historyNote === null ? null : <p class="tkr-board-note" role="status">{historyNote}</p>}
      <h2 class="tkr-board-heading tkr-visually-hidden">Board</h2>
      <div class="tkr-board-stage">
      {/* The board shelf: what is on this board and what to paint with, beside the canvas (story 30.3). */}
      <aside class="tkr-board-shelf" aria-label="Board shelf">
      <div class="tkr-board-scene-controls" ref={sceneControls}>
        <BoardSceneOutline board={snapshot} state={state} editor={editor} commands={commands} />
      </div>
      {layers === 0 ? null : (
        <details class="tkr-board-layers-disclosure" open>
        <summary>Layer visibility</summary>
        <fieldset class="tkr-board-visibility">
          <legend class="tkr-visually-hidden">Visible layers</legend>
          {Array.from({ length: layers }, (_, index) => {
            const current = index === currentLayer;
            const shown = !state.hidden.includes(index);
            return (
              <div key={index} class={current ? "tkr-board-layer tkr-board-layer-current" : "tkr-board-layer"}>
                <label class="tkr-board-visible" title={current ? "Active layer visible" : shown ? "Hide layer" : "Show layer"}>
                  <input
                    type="checkbox"
                    class="tkr-board-eye-input"
                    checked={shown}
                    disabled={current}
                    aria-describedby={current ? `${ids}-current-note` : undefined}
                    onChange={(event) => { editor.setLayerVisible(index, event.currentTarget.checked); }}
                  />
                  <span class="tkr-board-eye" aria-hidden="true"><IconGlyph icon={shown ? "eye" : "eyeOff"} /></span>
                  <span class="tkr-visually-hidden">Layer {index + 1}{snapshot.layerTitles[index + 1] ? ` – ${snapshot.layerTitles[index + 1]}` : ""}</span>
                </label>
                <span class="tkr-board-layer-name" aria-current={current ? "true" : undefined}>
                  <span class="tkr-board-layer-number">{index + 1}</span>{snapshot.layerTitles[index + 1] || `Layer ${index + 1}`}
                </span>
              </div>
            );
          })}
          <div class="tkr-board-layer">
            <label class="tkr-board-visible" title={snapshot.backgroundImage === "" ? "No background image" : "Background (B)"}>
              <input
                type="checkbox"
                class="tkr-board-eye-input"
                checked={state.showBackground && snapshot.backgroundImage !== ""}
                disabled={snapshot.backgroundImage === ""}
                aria-keyshortcuts="B"
                onChange={() => commands.execute("board.toggleBackground")}
              />
              <span class="tkr-board-eye" aria-hidden="true"><IconGlyph icon={state.showBackground && snapshot.backgroundImage !== "" ? "eye" : "eyeOff"} /></span>
              <span class="tkr-visually-hidden">Background image (B){snapshot.backgroundImage === "" ? " – none" : ""}</span>
            </label>
            <span class="tkr-board-layer-name tkr-board-layer-background">Background{snapshot.backgroundImage === "" ? " (none)" : ""}</span>
          </div>
          <p id={`${ids}-current-note`} class="tkr-visually-hidden">Active layer visible</p>
          <div class="tkr-board-layer-actions">
            <CommandButton command="board.showOnlyCurrentLayer" class="tkr-board-only-current">Show only current</CommandButton>
            <CommandButton command="board.showAllLayers" class="tkr-board-show-all">Show all</CommandButton>
          </div>
        </fieldset>
        </details>
      )}
      {state.mode === "tiles" && browser !== undefined
        ? <div ref={browserRoot} class="tkr-board-browser" role="group" aria-label="Brush picker" aria-describedby={`${ids}-brush-empty`} tabIndex={-1}
            onBlurCapture={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) brushReturnFocus.current = null;
            }}
            onKeyDown={(event) => {
              const target = brushReturnFocus.current;
              if (event.defaultPrevented || event.key !== "Escape" || !target?.isConnected
                || (event.target instanceof Element && event.target.closest("dialog[open]") !== null)) return;
              event.preventDefault();
              event.stopPropagation();
              target.focus();
            }}>
            <TilesetBrowser context={browser} presentation="sheet" emptyStatusId={`${ids}-brush-empty`} onPublished={() => setPublicationRevision((revision) => revision + 1)} />
          </div> : null}
      <BoardLightingView doc={doc} disabled={readOnly} ui={shadeUi} onUi={setShadeUi} board={shadeSubmit} pendingEdits={pendingEdits} collapsed />
      </aside>
      <div class="tkr-board-canvas-column">
      <div class="tkr-board-picture">
        <BoardCanvas editor={editor} state={state} board={snapshot} picture={picture} stamp={brush?.kind === "stamp" ? brush.stamp : null}
          preferences={boardPreferences} startPicking={pickingStart} startMarker={startMarker}
          onCellKeyDown={(event) => onCellKeyDown(event, editor.getState().cursor, false)}
          arrivalPicking={arrivalPicking} onArrivalCell={chooseArrivalCell}
          onStartCell={chooseStartCell}
          colourPicking={colourPicker !== null} onColourPixel={(colour) => { colourPicker?.(colour); setColourPicker(null); }}
          shade={{ ui: shadeUi, onUi: setShadeUi, submit: shadeSubmit.submit, onMessage: shadeSubmit.setMessage, disabled: readOnly }} />
        {picture === null ? (
          <p class="tkr-board-preview-state" role="status">Drawing board…</p>
        ) : picture.ok ? (
          picture.warnings.length === 0 ? null : (
            <ul class="tkr-board-warnings" aria-label="Files the picture could not use">
              {picture.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )
        ) : (
          <p class="tkr-board-preview-state" role="status">No picture · {picture.message}</p>
        )}
      </div>
      {state.mode === "tiles" ? <HelpTip label="Board keys">
        <dl class="tkr-board-note">
          <dt>Arrow keys</dt><dd>Move one cell</dd>
          <dt>Space</dt><dd>Use current tool</dd>
          <dt>Enter</dt><dd>Edit tile reference</dd>
          <dt>L</dt><dd>Choose brush</dd>
          <dt>Esc</dt><dd>Cancel</dd>
        </dl>
      </HelpTip> : <HelpTip label={polygonMode ? "Drawing regions" : "Placing objects"}>
        <dl class="tkr-board-note">
          {polygonMode ? <>
            <dt>Click</dt><dd>Add point</dd>
            <dt>Right-click</dt><dd>Close region</dd>
            <dt>Ctrl+right-click</dt><dd>Leave open</dd>
            <dt>Shift</dt><dd>Constrain</dd>
            <dt>Ctrl</dt><dd>Reverse snapping</dd>
            <dt>Alt</dt><dd>Remove nearby point</dd>
            <dt>Select</dt><dd>Move points</dd>
            <dt>Select drag</dt><dd>Box select</dd>
          </> : <>
            <dt>Draw</dt><dd>Place default object</dd>
            <dt>Select drag</dt><dd>Move selection</dd>
            <dt>Inspector</dt><dd>Source and coordinates</dd>
          </>}
        </dl>
      </HelpTip>}
      {pending !== null && pending.kind === "corner" && pending.keyboard ? (
        <p class="tkr-board-note" role="status">
          First corner {pending.anchor.x + 1}, {pending.anchor.y + 1} · Space finishes · Escape cancels
        </p>
      ) : null}
      {state.message === null ? null : (
        <p class="tkr-board-message" role={state.message.kind === "error" ? "alert" : "status"}>{state.message.text}</p>
      )}
      </div>
      </div>
      {polygonMode ? <div class="tkr-board-toolbar" role="toolbar" aria-label="Region actions">
        <CommandButton command="board.subdivide">Subdivide segments (Z)</CommandButton>
        <CommandButton command="board.resumePath">Resume drawing (X)</CommandButton>
        <CommandButton command="board.deletePoints">Delete selected points</CommandButton>
        {state.pending?.kind === "object-path" ? <>
          <CommandButton command="board.finishClosedPath">Finish closed</CommandButton>
          <CommandButton command="board.finishOpenPath">Finish open</CommandButton>
        </> : null}
      </div> : null}
      {size.width === 0 || size.height === 0 || layers === 0 ? (
        <p class="tkr-board-empty">This board has no cells.</p>
      ) : (
        <div
          ref={grid}
          class="tkr-board-grid tkr-visually-hidden"
          role="grid"
          aria-label={`Tiles on layer ${currentLayer + 1}${title === "" ? "" : `, ${title}`}`}
          aria-rowcount={size.height}
          aria-colcount={size.width}
        >
          {Array.from({ length: rows }, (_, row) => (
            <div key={row} role="row" aria-rowindex={originY + row + 1}>
              {Array.from({ length: columns }, (_, column) => {
                const cx = originX + column;
                const cy = originY + row;
                const here = boardTileAt(snapshot, currentLayer, cx, cy);
                const active = cx === x && cy === y;
                const on = cellOnBoard(snapshot, cx, cy);
                const selected = selection !== null && selection.layer === currentLayer && cx >= selection.rect.x0 && cx <= selection.rect.x1 && cy >= selection.rect.y0 && cy <= selection.rect.y1;
                return (
                  <div key={column} role="gridcell" aria-colindex={cx + 1} aria-selected={active || selected}>
                    <button
                      type="button"
                      data-editor-commands="exclude"
                      class={active ? "tkr-board-cell tkr-board-cell-selected" : on ? "tkr-board-cell" : "tkr-board-cell tkr-board-cell-off"}
                      tabIndex={active ? 0 : -1}
                      aria-disabled={on ? undefined : true}
                      aria-keyshortcuts={active && browser !== undefined ? "L" : undefined}
                      aria-label={`Column ${cx + 1}, row ${cy + 1}: ${on ? (here === null || here === "" ? "empty" : here) : "off the board"}`}
                      onClick={() => editor.setCursor({ x: cx, y: cy })}
                      onKeyDown={(event) => onCellKeyDown(event, { x: cx, y: cy }, true)}
                    >
                      {on ? cellText(here) : "×"}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
      <CommandButton command="board.save" data-editor-save="true" class="tkr-board-save">Save</CommandButton>
      {failure === null || (failure.kind === "conflict" && conflict !== null) ? null : (
        <p class="tkr-board-error" role="alert">{failure.message}</p>
      )}
      </div>
      {workspace === undefined ? <div class="tkr-board-standalone">
        <BoardPropertiesView
          doc={doc}
          disabled={readOnly}
          onEdited={onEdited}
          {...(navigation === undefined ? {} : { navigation })}
          {...(audition === undefined ? {} : { audition })}
          pendingEdits={pendingEdits}
          onChooseStart={() => chooseStart(doc.getSnapshot().revision)}
          onPreview={previewSettings}
        />
        {state.mode === "tiles" && inspector.projection.tileSelection != null ? (
          <BoardTileSelectionView selection={inspector.projection.tileSelection} disabled={readOnly}
            onOffset={(columns, rows) => setMoveBy({ columns, rows })}
            onMove={(copy) => commands.execute(copy ? "board.copySelection" : "board.moveSelection")}
            onErase={() => commands.execute("board.eraseSelection")}
            onClear={() => commands.execute("board.clearSelection")} />
        ) : null}
        <div class="tkr-board-standalone-objects" hidden={state.mode === "tiles"}>
        <BoardObjectsView doc={doc} snapshot={snapshot} mode={objectMode.current}
          selection={state.objectSelection} pointSelection={state.pointSelection} disabled={readOnly || state.busy || state.mode === "tiles"}
          lockedGuides={state.lockedGuides}
          pendingEdits={pendingEdits} onEdited={onEdited} onSelect={(index) => editor.selectObject(index)}
          onReturnToDraft={(selection) => editor.selectTarget(selection)}
          onSelectPoints={(indices) => editor.selectPoints(indices)} onCreate={() => editor.createObject()}
          onDelete={() => editor.removeObject()} onReorder={(index) => editor.reorderObject(index)}
          onPickTransparent={chooseColour}
          {...(objectNavigation === undefined ? {} : { navigation: objectNavigation })} />
        </div>
      </div> : null}
      </div>
      {/* The board's status bar (story 30.3): facts about this board view, not a second workbench status bar. */}
      <div class="tkr-board-foot">
      <div class="tkr-board-tile-entry">
      <div class="tkr-board-row tkr-board-cell-row" hidden={state.mode !== "tiles" || !tileEntry} onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        cancelTileEntry();
      }}>
        <label for={`${ids}-tile`}>
          Tile for column {x + 1}, row {y + 1}
        </label>
        <input
          id={`${ids}-tile`}
          ref={tileField}
          type="text"
          value={draftRef.current}
          readOnly={readOnly || layers === 0}
          aria-describedby={`${ids}-state${refusal === null ? "" : ` ${ids}-error`}`}
          aria-invalid={refusal === null ? undefined : true}
          onInput={(event) => {
            draftRef.current = event.currentTarget.value;
            // Typing back to the cell's own tile leaves nothing to paint, and a browser then reports no change either.
            unpainted.current = draftRef.current === (tile ?? "") ? null : cellKey;
            setDraft(draftRef.current);
          }}
          onChange={(event) => {
            draftRef.current = event.currentTarget.value;
            commands.execute("board.paintTile");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            if (readOnly) cancelTileEntry();
            else commands.execute("board.paintTile");
          }}
        />
      <CommandButton command="board.paintBrush" class="tkr-board-brush">
        {brushSelection?.boardTile === null || brushSelection === null ? "No brush" : `Paint ${brushSelection.label} here`}
      </CommandButton>
      <CommandButton command="board.editArtwork" class="tkr-board-edit-artwork" />
      <HelpTip label="Painting from the keyboard"><p class="tkr-board-brush-note" role="note">Paints one cell</p></HelpTip>
      </div>
      {refusal === null ? null : (
        <p id={`${ids}-error`} class="tkr-board-error" role="alert">
          Tile unchanged · {refusal}
        </p>
      )}
      {artworkError === null || state.mode !== "tiles" ? null : <p class="tkr-board-error" role="alert">Artwork not opened · {artworkError}</p>}
      </div>
      <footer class="tkr-board-statusbar" aria-label="Board status">
        <span class="tkr-board-summary">
          {size.width} × {size.height} cells, {layers} {layers === 1 ? "layer" : "layers"}
          {snapshot.coordType & 2 ? ", isometric (rotated)" : snapshot.coordType & 1 ? ", isometric (stacked)" : ""}
        </span>
        {layers === 1 ? <span class="tkr-board-status-layer">Layer 1{title === "" ? "" : ` – ${title}`}</span> : null}
        {layers === 0 ? null : <span class="tkr-board-status-cell" aria-live="polite">Column {x + 1}, row {y + 1}</span>}
        <DocumentSaveState
          as="span"
          prefix="tkr-board"
          stateId={`${ids}-state`}
          saving={snapshot.saving || savePending}
          dirty={snapshot.dirty}
        />
      </footer>
      </div>
      {workspace?.kind === "local" ? (
        <LocalBoardInspector shelf={workspace.inspector} doc={doc} state={inspector.projection} run={inspector.run} isLive={inspector.isLive}
          onEdited={onEdited} pendingEdits={pendingEdits} commands={commands} onKeyDown={onBoardKeyDown}
          reportNotice={(message) => {
            if (workspace.inspector.isConnected && workspace.inspector.closest("[hidden]") === null) return false;
            workspace.reportNotice(message);
            return true;
          }}
          {...(navigation === undefined ? {} : { navigation })}
          {...(objectNavigation === undefined ? {} : { objectNavigation })}
          {...(audition === undefined ? {} : { audition })}
          onSettingsPreview={previewSettings} />
      ) : null}
    </CommandScope>
  );
}
