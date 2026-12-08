import type { NativeRegionBrushCreation } from "@tk-reawakened/editor-model";
import { ASSET_FOLDERS, DEFAULT_EDITOR_PREFERENCES, createPendingEdits, kindById, kindForPath, type AnyDocument, type AssetKind, type ApplyOptions, type ApplyResult, type BoardPicture, type BoardPreviewRequest, type EditorPreferences, type PendingEdits, type SettleFailureKind, type SettleReason, type ConflictChoice, type ConflictResult, type DocumentSnapshot, type PickOutcome, type SaveResult, type SpriteDocumentSnapshot } from "@tk-reawakened/editor-model";
import { isTileDestinationRequest, type SavedTilesetSheetBrush, type TileDestinationRequest, type TileDestinationReview, type TileDestinationService, type TilesetSheetBrushAction, type TilesetSheetGrowthAction, type TilesetSheetSelection } from "@tk-reawakened/editor-model";
import { platformError, type Capability, type DirectoryEntry, type OutsideFile, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { createBrowserSession, type BrowserSession, type BrowserState, type BrowserStatePatch } from "@tk-reawakened/editor-ui/browser-session";
import type { NativeRegionBrushAuthoring, NativeRegionBrushCreateRequest } from "@tk-reawakened/editor-ui";
import type { AnimationAuthoring, AnimationBitmap, AnimationCommand, CheckpointEntry, CheckpointGroup } from "@tk-reawakened/editor-model";
import type { CurationRequest, CurationSnapshot, TilesetCurationPort } from "@tk-reawakened/editor-model";
import { parseTilesetCurationBridgeRequest } from "./tileset-curation-bridge.ts";

/** What a view asks to choose: an asset of `kind` for a field, accepting `extensions` (lower-case with the dot; empty accepts any). */
export interface AssetPickRequest {
  readonly kind: AssetKind;
  readonly extensions: readonly string[];
  /** Also offer files outside `extensions` whose own bytes the field accepts (audio: a WAV or MIDI header). */
  readonly content?: "audio";
  /** What the field is called, in words for the confirmation. */
  readonly field: string;
}

/**
 * Picture and sound files that no document kind claims, which a linked visit still hands to VS Code's own open command (what shows is VS Code's choice; its media preview does not register MIDI). This
 * is the one list: the extension host opens them, and the webview offers Open only for them and for registered kinds.
 */
const NATIVE_VISIT_EXTENSIONS = [".bmp", ".gif", ".jpg", ".jpeg", ".png", ".wav", ".mid", ".midi"] as const;

/** Whether `path` names a picture or sound handed to VS Code's own open command (decided by its name, as a visit is). */
export function isNativeVisitPath(path: string): boolean {
  const lower = path.toLowerCase();
  return NATIVE_VISIT_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Whether a linked visit of `path` can open an editor: a registered document kind, or VS Code's own open command. */
export function canVisitPath(path: string): boolean {
  return kindForPath(path) !== null || isNativeVisitPath(path);
}

/** The result of following a link to another document. */
export type VisitOutcome = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly message: string };
/** The result of going back from a visit; `message` says when the origin had to be opened again. */
export type ReturnOutcome = { readonly ok: true; readonly path: string; readonly message: string | null } | { readonly ok: false; readonly message: string };

/** A snapshot as it crosses the bridge: plain data, whatever the kind (the kind says which fields it has). */
export type BridgedSnapshot = DocumentSnapshot<unknown>;
function isCharacterSnapshot(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const character = value as Record<string, unknown>;
  const stats = character.stats;
  const stringList = (list: unknown, length: number): boolean =>
    Array.isArray(list) && list.length === length && list.every((entry: unknown) => typeof entry === "string");
  const numberList = (list: unknown, length: number): boolean =>
    Array.isArray(list) && list.length === length && list.every((entry: unknown) => typeof entry === "number" && Number.isInteger(entry));
  if (typeof character.name !== "string" || typeof character.profilePicture !== "string"
    || typeof character.specialMoveCategory !== "string" || typeof character.levelUpProgram !== "string"
    || !stringList(character.variableNames, 9) || !stringList(character.accessorySlots, 11)
    || !numberList(character.bodySlots, 7) || !numberList(character.levelIncreases, 4)) return false;
  if (typeof stats !== "object" || stats === null) return false;
  const fields = stats as Record<string, unknown>;
  for (const field of ["experience", "hp", "maxHp", "dp", "fp", "smp", "maxSmp", "level"]) {
    if (typeof fields[field] !== "number" || !Number.isInteger(fields[field])) return false;
  }
  for (const field of ["hasSpecialMoves", "firstLevelExp", "experienceIncrease", "maxLevel", "levelUpType"]) {
    if (typeof character[field] !== "number" || !Number.isInteger(character[field])) return false;
  }
  return Array.isArray(character.specialMoves) && character.specialMoves.length === 201
    && character.specialMoves.every((move: unknown) => {
      if (typeof move !== "object" || move === null) return false;
      const slot = move as Record<string, unknown>;
      return typeof slot.file === "string" && typeof slot.condVar === "string" && typeof slot.condValue === "string"
        && typeof slot.minExp === "number" && Number.isInteger(slot.minExp)
        && typeof slot.minLevel === "number" && Number.isInteger(slot.minLevel);
    });
}

export function isSpriteSnapshot(snapshot: BridgedSnapshot, kind: string): snapshot is SpriteDocumentSnapshot {
  const isStringList = (value: unknown): value is readonly string[] =>
    Array.isArray(value) && value.every((entry: unknown) => typeof entry === "string");
  const isBasePair = (value: unknown): boolean => value === null || (
    Array.isArray(value) && value.length === 2 && value.every((base: unknown) =>
      typeof base === "object" && base !== null && "points" in base && Array.isArray(base.points) && base.points.length >= 3
      && base.points.every((point: unknown) => typeof point === "object" && point !== null && "x" in point && "y" in point
        && typeof point.x === "number" && Number.isInteger(point.x) && typeof point.y === "number" && Number.isInteger(point.y)))
  );
  if (!("actorType" in snapshot) || snapshot.actorType !== kind || (kind !== "character" && kind !== "item")) return false;
  if (!("actorName" in snapshot) || typeof snapshot.actorName !== "string" || !("minor" in snapshot) || typeof snapshot.minor !== "number" || !Number.isInteger(snapshot.minor)) return false;
  if (!("character" in snapshot) || (kind === "item" ? snapshot.character !== null : !isCharacterSnapshot(snapshot.character))) return false;
  const expectedBattleStances = kind === "character" ? snapshot.minor < 5 ? 0 : 5 : 1;
  if (!("battleAnimations" in snapshot) || !isStringList(snapshot.battleAnimations) || snapshot.battleAnimations.length !== expectedBattleStances) return false;
  if (!("customStances" in snapshot) || !Array.isArray(snapshot.customStances) || !snapshot.customStances.every((stance: unknown) =>
    typeof stance === "object" && stance !== null && "handle" in stance && typeof stance.handle === "string"
    && "animation" in stance && typeof stance.animation === "string")) return false;
  if (!("speed" in snapshot) || (snapshot.speed !== null && typeof snapshot.speed !== "number")) return false;
  if (!("idleTime" in snapshot) || (snapshot.idleTime !== null && typeof snapshot.idleTime !== "number")) return false;
  if (!("vectorBases" in snapshot) || !isBasePair(snapshot.vectorBases)) return false;
  return "graphicsUnavailable" in snapshot && (snapshot.graphicsUnavailable === null || typeof snapshot.graphicsUnavailable === "string");
}

export type AnimationActionResult = PlatformResult<CheckpointGroup | readonly CheckpointEntry[] | void>;
type HistoryDirection = "undo" | "redo";
type WorkbenchHistoryResult = { readonly ok: true } | { readonly ok: false; readonly message: string };
export type BridgeMessage =
  | { readonly type: "initialize"; readonly kind: string; readonly revision?: number; readonly snapshot: BridgedSnapshot; readonly capabilities: readonly Capability[]; readonly browserState: BrowserState; readonly boardPreferences: EditorPreferences; readonly initialBoardPath?: string; readonly sourceTile?: number; readonly readOnly?: boolean; readonly saveLocks?: readonly number[]; readonly tileDestinationAvailable?: boolean; readonly curationAvailable?: boolean }
  /** A source visit asked for a one-based tile: every live view of this document selects it without changing the document. */
  | { readonly type: "source-target"; readonly tile: number }
  | { readonly type: "board-preferences"; readonly preferences: EditorPreferences }
  | { readonly type: "document-revision"; readonly revision: number }
  | { readonly type: "snapshot"; readonly snapshot: BridgedSnapshot }
  | { readonly type: "browser-state"; readonly changes: BrowserStatePatch }
  | { readonly type: "edit-result"; readonly requestId: string; readonly result: ApplyResult; readonly snapshot: BridgedSnapshot }
  | { readonly type: "font-edit-result"; readonly requestId: string; readonly result: ApplyResult }
  | { readonly type: "save-result"; readonly requestId: string; readonly result: SaveResult; readonly snapshot: BridgedSnapshot }
  | { readonly type: "workbench-history-result"; readonly requestId: string; readonly result: WorkbenchHistoryResult }
  | { readonly type: "conflict-result"; readonly requestId: string; readonly result: ConflictResult; readonly snapshot: BridgedSnapshot }
  | { readonly type: "preview-result"; readonly requestId: string; readonly picture: BoardPicture }
  | { readonly type: "read-project-result"; readonly requestId: string; readonly result: PlatformResult<Uint8Array> }
  | { readonly type: "visit-result"; readonly requestId: string; readonly outcome: VisitOutcome }
  | { readonly type: "initial-board-result"; readonly requestId: string; readonly outcome: ReturnOutcome }
  | { readonly type: "return-result"; readonly requestId: string; readonly outcome: ReturnOutcome }
  | { readonly type: "pick-result"; readonly requestId: string; readonly outcome: PickOutcome }
  | { readonly type: "browser-list-result"; readonly requestId: string; readonly result: PlatformResult<readonly DirectoryEntry[]> }
  | { readonly type: "browser-read-result"; readonly requestId: string; readonly result: PlatformResult<Uint8Array> }
  | { readonly type: "animation-action-result"; readonly requestId: string; readonly result: AnimationActionResult }
  /** The reviewed import completed or was cancelled, or failed with a message to show. */
  | { readonly type: "import-as-scene-result"; readonly requestId: string; readonly result: PlatformResult<void> }
  | { readonly type: "save-image-result"; readonly requestId: string; readonly result: PlatformResult<boolean> }
  | { readonly type: "pick-tile-image-result"; readonly requestId: string; readonly result: PlatformResult<OutsideFile | null> }
  | { readonly type: "tile-destination-result"; readonly requestId: string; readonly result: PlatformResult<TileDestinationReview> }
  | { readonly type: "tileset-sheet-grow-result"; readonly requestId: string; readonly result: PlatformResult<CheckpointGroup> }
  | { readonly type: "tileset-sheet-brush-result"; readonly requestId: string; readonly result: PlatformResult<SavedTilesetSheetBrush> }
  | { readonly type: "native-region-brush-create-result"; readonly requestId: string; readonly result: PlatformResult<NativeRegionBrushCreation> }
  | { readonly type: "native-region-brush-select-result"; readonly requestId: string; readonly result: PlatformResult<void> }
  | { readonly type: "tileset-curation-result"; readonly requestId: string; readonly result: PlatformResult<CurationSnapshot> }
  /** The extension host is about to save, back up, revert or move the document: the webview answers `settled` once every edit it accepted has reached it (#2613). */
  | { readonly type: "settle"; readonly requestId: string; readonly reason?: SettleReason; readonly saveLock?: number }
  /** The save the host locked this view for is over: text entry is allowed again. */
  | { readonly type: "unlock"; readonly saveLock: number };

export type EditorHostRequest =
  | { readonly type: "ready" }
  | ({ readonly type: "edit"; readonly command: unknown; readonly requestId: string } & ApplyOptions)
  | { readonly type: "save"; readonly requestId: string }
  | { readonly type: "workbench-history"; readonly requestId: string; readonly direction: HistoryDirection }
  | { readonly type: "resolve-conflict"; readonly choice: ConflictChoice; readonly requestId: string }
  | { readonly type: "preview"; readonly requestId: string; readonly request?: BoardPreviewRequest }
  | { readonly type: "read-project"; readonly requestId: string; readonly path: string }
  | { readonly type: "visit"; readonly requestId: string; readonly path: string }
  /** Open a source and select its one-based tile (a tileset's tile); the extension host keeps one document per path. */
  | { readonly type: "visit-source"; readonly requestId: string; readonly path: string; readonly tile: number }
  | { readonly type: "visit-reference"; readonly requestId: string; readonly path: string }
  | { readonly type: "return-visit"; readonly requestId: string }
  | { readonly type: "set-initial-board"; readonly requestId: string; readonly path: string }
  | { readonly type: "pick-asset"; readonly requestId: string; readonly request: AssetPickRequest }
  | { readonly type: "browser-context"; readonly changes: BrowserStatePatch }
  | { readonly type: "browser-list"; readonly requestId: string; readonly path: string }
  | { readonly type: "browser-read"; readonly requestId: string; readonly path: string }
  | { readonly type: "animation-action"; readonly requestId: string; readonly action: "commit" | "list" | "retry" | "restore" | "delete" | "ignore"; readonly id?: string; readonly command?: AnimationCommand; readonly bitmaps?: readonly AnimationBitmap[] }
  /** Import this saved board as a native scene. The document's own identity is the only source; a webview sends no path. */
  | { readonly type: "import-as-scene"; readonly requestId: string }
  | { readonly type: "run-board-upgrade"; readonly requestId: string; readonly operation: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector" }
  | { readonly type: "save-image"; readonly requestId: string; readonly fileName: string; readonly bytes: Uint8Array }
  | { readonly type: "pick-tile-image"; readonly requestId: string }
  | { readonly type: "tile-destination"; readonly requestId: string; readonly request: TileDestinationRequest }
  | { readonly type: "tileset-sheet-grow"; readonly requestId: string; readonly bitmapPath: string; readonly width: number; readonly height: number }
  | { readonly type: "tileset-sheet-brush"; readonly requestId: string; readonly bitmapPath: string; readonly fileName: string; readonly selection: TilesetSheetSelection; readonly references: readonly string[] }
  | { readonly type: "native-region-brush-create"; readonly requestId: string; readonly request: NativeRegionBrushCreateRequest }
  | { readonly type: "native-region-brush-cancel"; readonly requestId: string }
  | { readonly type: "native-region-brush-select"; readonly requestId: string; readonly tilesetPath: string }
  | { readonly type: "tileset-curation"; readonly requestId: string; readonly request: CurationRequest }
  /** The answer to `settle`. It is sent after every edit the webview accepted, so the channel's order puts those edits before it. */
  | { readonly type: "settled"; readonly requestId: string; readonly ok?: boolean; readonly message?: string; readonly kind?: SettleFailureKind };

export type VscodeApi = { postMessage(message: EditorHostRequest): void; getState(): unknown; setState(state: unknown): void };

/** What the bridge needs from the extension host's side of one custom document. */
export interface BridgedDocument {
  activeSaveLocks?(): readonly number[];
  readonly model: AnyDocument;
  readonly capabilities: readonly Capability[];
  readonly browserSession: BrowserSession;
  browserList(path: string): Promise<PlatformResult<readonly DirectoryEntry[]>>;
  browserRead(path: string): Promise<PlatformResult<Uint8Array>>;
  didEdit(editId: string): void;
  /** An accepted keystroke continued the latest edit (ADR 0022 D16.2): no new undo entry, but the content changed. */
  didAmend?(): void;
  saveThroughWorkbench(): Promise<SaveResult>;
  runHistory?(direction: HistoryDirection): Promise<WorkbenchHistoryResult>;
  resolveConflict(choice: ConflictChoice): Promise<ConflictResult>;
  /** The picture of the board or tile bitmap as the one compositor draws it from the project's files, a board with only the layers and background the request shows; only those two have one. */
  preview(request?: BoardPreviewRequest): Promise<BoardPicture>;
  /** The board-editor preferences in force for this document's project (T-33). */
  boardPreferences(): EditorPreferences;
  visit(path: string, reference?: boolean): Promise<VisitOutcome>;
  /** Open a source for the shared browser and select its one-based tile; the same one document per path answers. */
  visitSource(path: string, tile: number): Promise<VisitOutcome>;
  /** A source visit this document was opened for, as its one-based tile, until another visit names one. */
  sourceTarget(): number | undefined;
  returnFromVisit(): Promise<ReturnOutcome>;
  setInitialBoard(path: string): Promise<ReturnOutcome>;
  initialBoardPath(): Promise<string | undefined>;
  pickAsset(request: AssetPickRequest): Promise<PickOutcome>;
  animationAction?(action: "commit" | "list" | "retry" | "restore" | "delete" | "ignore", id?: string, command?: AnimationCommand, bitmaps?: readonly AnimationBitmap[]): Promise<AnimationActionResult>;
  /** Run the reviewed import of this saved board and open the created scene; only a live board document implements it. */
  importAsScene?(): Promise<PlatformResult<void>>;
  runBoardUpgrade?(operation: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector"): Promise<void>;
  saveImage?(fileName: string, bytes: Uint8Array): Promise<PlatformResult<boolean>>;
  pickTileImage?(): Promise<PlatformResult<OutsideFile | null>>;
  tileDestinationAvailable?(): boolean;
  readonly tileDestination?: TileDestinationService;
  readonly growSheet?: TilesetSheetGrowthAction;
  readonly saveSheetBrush?: TilesetSheetBrushAction;
  readProject(path: string): Promise<PlatformResult<Uint8Array>>;
  /** A webview answered a `settle` request: every edit it had accepted has reached this document (#2613). */
  readonly curationPort?: TilesetCurationPort;
  viewSettled?(requestId: string, settled?: boolean, message?: string, kind?: SettleFailureKind): void;
}

export function scopeEditorHostRequest(request: EditorHostRequest, scope: string): EditorHostRequest {
  return request.type === "edit" && typeof request.coalesce === "string"
    ? { ...request, coalesce: `${scope}:${request.coalesce}` }
    : request;
}
/** Extension-host document actions are authoritative; UI saves enter VS Code's custom-editor lifecycle. */
export async function handleEditorHostRequest(
  document: BridgedDocument,
  request: EditorHostRequest,
  postMessage: (message: BridgeMessage) => unknown,
): Promise<void> {
  if (request.type === "ready") {
    const initialBoardPath = await document.initialBoardPath();
    const sourceTile = document.sourceTarget();
    const saveLocks = document.activeSaveLocks?.();
    await postMessage({
      type: "initialize",
      revision: document.model.editRevision,
      kind: document.model.kind,
      snapshot: document.model.getSnapshot(),
      capabilities: document.capabilities,
      browserState: document.browserSession.getSnapshot(),
      boardPreferences: document.boardPreferences(),
      ...(initialBoardPath === undefined ? {} : { initialBoardPath }),
      ...(sourceTile === undefined ? {} : { sourceTile }),
      ...(saveLocks === undefined || saveLocks.length === 0 ? {} : { saveLocks }),
      ...(document.tileDestinationAvailable?.() === true ? { tileDestinationAvailable: true } : {}),
      curationAvailable: document.curationPort !== undefined,
    });
  } else if (request.type === "set-initial-board") {
    await postMessage({ type: "initial-board-result", requestId: request.requestId, outcome: await document.setInitialBoard(request.path) });
  } else if (request.type === "browser-context") {
    applyBrowserStatePatch(document.browserSession, request.changes);
  } else if (request.type === "browser-list") {
    await postMessage({ type: "browser-list-result", requestId: request.requestId, result: await document.browserList(request.path) });
  } else if (request.type === "browser-read") {
    await postMessage({ type: "browser-read-result", requestId: request.requestId, result: await document.browserRead(request.path) });
  } else if (request.type === "edit") {
    // A command is data from a webview: it is applied only if it has the shape of this document's kind (never trust a webview).
    const result: ApplyResult = kindById(document.model.kind)?.isCommand(request.command) === true
      ? document.model.apply(request.command as never, {
        ...(typeof request.coalesce === "string" ? { coalesce: request.coalesce } : {}),
        ...(request.expectedRevision === undefined ? {} : { expectedRevision: request.expectedRevision }),
      })
      : { ok: false, rejection: { reason: "invalid", message: `That is not an edit this ${document.model.kind} document understands.` } };
    // An amended edit continues the gesture whose edit VS Code already holds: its undo callback takes back the whole
    // gesture, and the tab is already unsaved, so no second entry is added (#3385).
    if (result.ok && result.amended !== true) document.didEdit(result.editId);
    else if (result.ok) document.didAmend?.();
    // Font snapshots publish through the subscription, independently of acknowledgements. A late reply must not
    // replace a newer snapshot (for example, one produced by native Undo while a reply was in flight).
    if (document.model.kind === "font") await postMessage({ type: "font-edit-result", requestId: request.requestId, result });
    else await postMessage({ type: "edit-result", requestId: request.requestId, result, snapshot: document.model.getSnapshot() });
  } else if (request.type === "workbench-history") {
    let result: WorkbenchHistoryResult;
    try {
      result = document.model.kind === "font" && document.runHistory !== undefined
        ? await document.runHistory(request.direction)
        : { ok: false, message: "Undo and Redo are not available for this document." };
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
    await postMessage({ type: "workbench-history-result", requestId: request.requestId, result });
  } else if (request.type === "save") {
    const result = await document.saveThroughWorkbench();
    await postMessage({ type: "save-result", requestId: request.requestId, result, snapshot: document.model.getSnapshot() });
  } else if (request.type === "settled") {
    document.viewSettled?.(request.requestId, request.ok !== false, request.message, request.kind === "held" ? "held" : "incomplete");
  } else if (request.type === "read-project") {
    const result = document.readProject === undefined
      ? platformError("unavailable", "This host cannot read project assets for the animation editor.")
      : await document.readProject(request.path);
    await postMessage({ type: "read-project-result", requestId: request.requestId, result });
  } else if (request.type === "animation-action") {
    const result = document.animationAction === undefined ? platformError("unavailable", "Animation recovery is unavailable.") : await document.animationAction(request.action, request.id, request.command, request.bitmaps);
    await postMessage({ type: "animation-action-result", requestId: request.requestId, result });
  } else if (request.type === "run-board-upgrade") {
    await document.runBoardUpgrade?.(request.operation);
  } else if (request.type === "import-as-scene") {
    // The board is this document's own identity; a webview cannot name another file, and an error is shown, not swallowed.
    const result = document.importAsScene === undefined
      ? platformError("unavailable", "This document has no reviewed board import.")
      : await document.importAsScene();
    await postMessage({ type: "import-as-scene-result", requestId: request.requestId, result });
  } else if (request.type === "save-image") {
    const result = document.saveImage === undefined
      ? platformError("unavailable", "This document cannot save image exports.")
      : await document.saveImage(request.fileName, request.bytes);
    await postMessage({ type: "save-image-result", requestId: request.requestId, result });
  } else if (request.type === "pick-tile-image") {
    const result = document.pickTileImage === undefined
      ? platformError("unavailable", "This host cannot choose a tile image.")
      : await document.pickTileImage();
    await postMessage({ type: "pick-tile-image-result", requestId: request.requestId, result });
  } else if (request.type === "tile-destination") {
    let result: PlatformResult<TileDestinationReview>;
    try {
      result = document.tileDestination === undefined || document.tileDestinationAvailable?.() !== true
        ? platformError("unavailable", "This document cannot save a tile into another tileset.")
        : await document.tileDestination(request.request);
    } catch (error) {
      result = platformError("io-error", error instanceof Error ? error.message : String(error));
    }
    await postMessage({ type: "tile-destination-result", requestId: request.requestId, result });
  } else if (request.type === "tileset-sheet-grow") {
    let result: PlatformResult<CheckpointGroup>;
    try {
      result = document.growSheet === undefined || document.tileDestinationAvailable?.() !== true
        ? platformError("unavailable", "This document cannot grow a sheet.")
        : await document.growSheet(request.bitmapPath, request.width, request.height);
    } catch (error) {
      result = platformError("io-error", error instanceof Error ? error.message : String(error));
    }
    await postMessage({ type: "tileset-sheet-grow-result", requestId: request.requestId, result });
  } else if (request.type === "tileset-sheet-brush") {
    let result: PlatformResult<SavedTilesetSheetBrush>;
    try {
      result = document.saveSheetBrush === undefined || document.tileDestinationAvailable?.() !== true
        ? platformError("unavailable", "This document cannot save a region brush.")
        : await document.saveSheetBrush(request.bitmapPath, request.fileName, request.selection, request.references);
    } catch (error) {
      result = platformError("io-error", error instanceof Error ? error.message : String(error));
    }
    await postMessage({ type: "tileset-sheet-brush-result", requestId: request.requestId, result });
  } else if (request.type === "preview") {
    await postMessage({ type: "preview-result", requestId: request.requestId, picture: await document.preview(request.request) });
  } else if (request.type === "visit" || request.type === "visit-reference") {
    await postMessage({ type: "visit-result", requestId: request.requestId, outcome: await document.visit(request.path, request.type === "visit-reference") });
  } else if (request.type === "visit-source") {
    await postMessage({ type: "visit-result", requestId: request.requestId, outcome: await document.visitSource(request.path, request.tile) });
  } else if (request.type === "return-visit") {
    await postMessage({ type: "return-result", requestId: request.requestId, outcome: await document.returnFromVisit() });
  } else if (request.type === "pick-asset") {
    await postMessage({ type: "pick-result", requestId: request.requestId, outcome: await document.pickAsset(request.request) });
  } else if (request.type === "native-region-brush-cancel") {
    return;
  } else if (request.type === "native-region-brush-create") {
    await postMessage({
      type: "native-region-brush-create-result", requestId: request.requestId,
      result: platformError("unavailable", "Native brush creation is only available in the native artwork source editor."),
    });
  } else if (request.type === "native-region-brush-select") {
    await postMessage({
      type: "native-region-brush-select-result", requestId: request.requestId,
      result: platformError("unavailable", "Native brush selection is only available in the native artwork source editor."),
    });
  } else if (request.type === "tileset-curation") {
    const result = document.curationPort === undefined
      ? platformError("unavailable", "This document has no current owning-game curation session.")
      : await document.curationPort.dispatch(request.request);
    await postMessage({ type: "tileset-curation-result", requestId: request.requestId, result });
  } else {
    const result = await document.resolveConflict(request.choice);
    await postMessage({ type: "conflict-result", requestId: request.requestId, result, snapshot: document.model.getSnapshot() });
  }
}
/** Read-only services bound to one saved history-version document, never to its live editor's write channel. */
export interface HistoryPreviewDocument {
  readonly model: AnyDocument;
  readonly path: string;
  readonly browserSession: BrowserSession;
  preview(request?: BoardPreviewRequest): Promise<BoardPicture>;
  browserList(path: string): Promise<PlatformResult<readonly DirectoryEntry[]>>;
  browserRead(path: string): Promise<PlatformResult<Uint8Array>>;
  readProject(path: string): Promise<PlatformResult<Uint8Array>>;
}

async function historyPreviewRead<T>(operation: () => Promise<PlatformResult<T>>): Promise<PlatformResult<T>> {
  try {
    return await operation();
  } catch (error) {
    return platformError("unavailable", error instanceof Error ? error.message : String(error));
  }
}

/** Answer the shared editor's correlated RPCs without exposing a writable live custom document. */
export async function handleHistoryPreviewRequest(
  document: HistoryPreviewDocument,
  value: unknown,
  postMessage: (message: BridgeMessage) => unknown,
): Promise<void> {
  if (!isEditorHostRequest(value)) return;
  const request = value;
  const denied = "History previews are read-only; this operation was not performed.";
  if (request.type === "ready") {
    await postMessage({
      type: "initialize",
      kind: document.model.kind,
      snapshot: document.model.getSnapshot(),
      capabilities: [],
      browserState: document.browserSession.getSnapshot(),
      boardPreferences: DEFAULT_EDITOR_PREFERENCES,
      readOnly: true,
    });
  } else if (request.type === "browser-context") {
    applyBrowserStatePatch(document.browserSession, request.changes);
  } else if (request.type === "browser-list") {
    await postMessage({ type: "browser-list-result", requestId: request.requestId, result: await historyPreviewRead(() => document.browserList(request.path)) });
  } else if (request.type === "browser-read") {
    await postMessage({ type: "browser-read-result", requestId: request.requestId, result: await historyPreviewRead(() => document.browserRead(request.path)) });
  } else if (request.type === "read-project") {
    await postMessage({ type: "read-project-result", requestId: request.requestId, result: await historyPreviewRead(() => document.readProject(request.path)) });
  } else if (request.type === "preview") {
    const started = Date.now();
    console.error("[history-preview-trace] handler-enter", { requestId: request.requestId, path: document.path, kind: document.model.kind });
    let picture: BoardPicture;
    try {
      picture = await document.preview(request.request);
    } catch (error) {
      picture = { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
    console.error("[history-preview-trace] composer-settled", { requestId: request.requestId, ok: picture.ok, elapsedMs: Date.now() - started, ...(picture.ok ? { width: picture.width, height: picture.height } : {}) });
    await postMessage({ type: "preview-result", requestId: request.requestId, picture });
    console.error("[history-preview-trace] response-posted", { requestId: request.requestId });
  } else if (request.type === "save-image") {
    await postMessage({ type: "save-image-result", requestId: request.requestId, result: platformError("permission-denied", denied) });
  } else if (request.type === "pick-tile-image") {
    await postMessage({ type: "pick-tile-image-result", requestId: request.requestId, result: platformError("permission-denied", denied) });
  } else if (request.type === "tile-destination") {
    await postMessage({ type: "tile-destination-result", requestId: request.requestId, result: platformError("permission-denied", denied) });
  } else if (request.type === "tileset-sheet-grow") {
    await postMessage({ type: "tileset-sheet-grow-result", requestId: request.requestId, result: platformError("permission-denied", denied) });
  } else if (request.type === "tileset-sheet-brush") {
    await postMessage({ type: "tileset-sheet-brush-result", requestId: request.requestId, result: platformError("permission-denied", denied) });
  } else if (request.type === "edit") {
    await postMessage({
      type: "edit-result",
      requestId: request.requestId,
      result: { ok: false, rejection: { reason: "read-only", message: denied } },
      snapshot: document.model.getSnapshot(),
    });
  } else if (request.type === "workbench-history") {
    await postMessage({ type: "workbench-history-result", requestId: request.requestId, result: { ok: false, message: denied } });
  } else if (request.type === "save") {
    await postMessage({
      type: "save-result",
      requestId: request.requestId,
      result: { ok: false, failure: { document: document.path, kind: "read-only", code: null, message: denied } },
      snapshot: document.model.getSnapshot(),
    });
  } else if (request.type === "resolve-conflict") {
    await postMessage({
      type: "conflict-result",
      requestId: request.requestId,
      result: { ok: false, reason: "cannot-reload", message: denied },
      snapshot: document.model.getSnapshot(),
    });
  } else if (request.type === "visit" || request.type === "visit-reference" || request.type === "visit-source") {
    await postMessage({ type: "visit-result", requestId: request.requestId, outcome: { ok: false, message: denied } });
  } else if (request.type === "return-visit") {
    await postMessage({ type: "return-result", requestId: request.requestId, outcome: { ok: false, message: denied } });
  } else if (request.type === "animation-action") {
    await postMessage({
      type: "animation-action-result",
      requestId: request.requestId,
      result: platformError("permission-denied", denied),
    });
  } else if (request.type === "import-as-scene") {
    await postMessage({ type: "import-as-scene-result", requestId: request.requestId, result: platformError("permission-denied", denied) });
  } else if (request.type === "pick-asset") {
    await postMessage({ type: "pick-result", requestId: request.requestId, outcome: { chosen: false } });
  } else if (request.type === "set-initial-board") {
    await postMessage({ type: "initial-board-result", requestId: request.requestId, outcome: { ok: false, message: denied } });
  }
}


/** Whether a value from a webview is an asset request: a known asset kind, text extensions and a field name. Never trust a webview. */
function isAssetPickRequest(value: unknown): value is AssetPickRequest {
  return typeof value === "object" && value !== null
    && "kind" in value && typeof value.kind === "string" && Object.prototype.hasOwnProperty.call(ASSET_FOLDERS, value.kind)
    && "extensions" in value && Array.isArray(value.extensions) && value.extensions.every((extension) => typeof extension === "string")
    && (!("content" in value) || value.content === undefined || value.content === "audio")
    && "field" in value && typeof value.field === "string" && value.field !== "";
}

/** Validate the board preview's layer list and optional display flags at the webview boundary. */
function isPreviewRequest(value: unknown): value is BoardPreviewRequest {
  if (typeof value !== "object" || value === null) return false;
  const layers = "visibleLayers" in value ? value.visibleLayers : undefined;
  const background = "showBackground" in value ? value.showBackground : undefined;
  const sprites = "showSprites" in value ? value.showSprites : undefined;
  const images = "showImages" in value ? value.showImages : undefined;
  const shading = "showShading" in value ? value.showShading : undefined;
  const lighting = "showLighting" in value ? value.showLighting : undefined;
  const purpose = "purpose" in value ? value.purpose : undefined;
  const camera = "camera" in value ? value.camera : undefined;
  const viewport = "viewport" in value ? value.viewport : undefined;
  const preserveComposition = "preserveComposition" in value ? value.preserveComposition : undefined;
  const layersOk = layers === undefined || (Array.isArray(layers) && layers.length <= 1024 && layers.every((layer) => Number.isInteger(layer) && layer >= 0));
  const cameraOk = camera === undefined || (typeof camera === "object" && camera !== null && "x" in camera && "y" in camera
    && typeof camera.x === "number" && Number.isFinite(camera.x) && typeof camera.y === "number" && Number.isFinite(camera.y));
  const viewportOk = viewport === undefined || (typeof viewport === "object" && viewport !== null && "width" in viewport && "height" in viewport
    && typeof viewport.width === "number" && typeof viewport.height === "number"
    && Number.isSafeInteger(viewport.width) && Number.isSafeInteger(viewport.height) && viewport.width > 0 && viewport.height > 0);
  return layersOk && (background === undefined || typeof background === "boolean") && (sprites === undefined || typeof sprites === "boolean")
    && (images === undefined || typeof images === "boolean") && (shading === undefined || typeof shading === "boolean")
    && (lighting === undefined || typeof lighting === "boolean") && (preserveComposition === undefined || typeof preserveComposition === "boolean")
    && (purpose === undefined || purpose === "export") && cameraOk && viewportOk;
}

function isProjectPath(value: unknown): value is string {
  return typeof value === "string" && (value === "" || (
    !value.startsWith("/") && !value.includes("\\") &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  ));
}

function isBrowserSelection(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const selection = value;
  return "kind" in selection && (selection.kind === "tiles" || selection.kind === "bitmaps")
    && "path" in selection && isProjectPath(selection.path)
    && "reference" in selection && typeof selection.reference === "string" && selection.reference !== ""
    && "label" in selection && typeof selection.label === "string"
    && "boardTile" in selection && (selection.boardTile === null || typeof selection.boardTile === "string")
    && "stamp" in selection && (selection.stamp === null || isStamp(selection.stamp));
}

/** A stamp is a tile bitmap's size in whole tiles; a webview's value is never trusted past this. */
function isStamp(value: unknown): boolean {
  return typeof value === "object" && value !== null
    && "width" in value && typeof value.width === "number" && Number.isInteger(value.width) && value.width > 0
    && "height" in value && typeof value.height === "number" && Number.isInteger(value.height) && value.height > 0;
}


function isAutotileMarks(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((path) => isProjectPath(path) && /\.(?:tst|iso)$/i.test(path));
}

export function isBrowserStatePatch(value: unknown): value is BrowserStatePatch {
  if (!Array.isArray(value)) return false;
  return value.every((change) => {
    if (typeof change !== "object" || change === null || !("field" in change) || !("value" in change)) return false;
    if (change.field === "selection") return change.value === null || isBrowserSelection(change.value);
    if (change.field === "path") return change.value === null || isProjectPath(change.value);
    if (change.field === "autotileMarks") return isAutotileMarks(change.value);
    return change.field === "scrollTop" && typeof change.value === "number" && Number.isFinite(change.value) && change.value >= 0;
  });
}

export function applyBrowserStatePatch(session: BrowserSession, changes: BrowserStatePatch): void {
  const update: { -readonly [Key in keyof BrowserState]?: BrowserState[Key] } = {};
  for (const change of changes) {
    if (change.field === "selection") update.selection = change.value;
    else if (change.field === "path") update.path = change.value;
    else if (change.field === "autotileMarks") update.autotileMarks = change.value;
    else update.scrollTop = change.value;
  }
  session.update(update);
}


export function isEditorHostRequest(value: unknown): value is EditorHostRequest {
  if (typeof value !== "object" || value === null || !("type" in value)) return false;
  if (value.type === "ready") return true;
  if (value.type === "browser-context") return "changes" in value && isBrowserStatePatch(value.changes);
  if (value.type === "tileset-curation") return parseTilesetCurationBridgeRequest(value) !== null;
  if (!("requestId" in value) || typeof value.requestId !== "string") return false;
  if (value.type === "native-region-brush-cancel") return true;
  if (value.type === "native-region-brush-create") {
    if (!("request" in value) || typeof value.request !== "object" || value.request === null) return false;
    const request = value.request;
    return "frameId" in request && typeof request.frameId === "string" && request.frameId !== ""
      && "regionId" in request && typeof request.regionId === "string" && request.regionId !== ""
      && "fileName" in request && typeof request.fileName === "string" && request.fileName !== ""
      && "expectedRevision" in request && typeof request.expectedRevision === "number"
      && Number.isSafeInteger(request.expectedRevision) && request.expectedRevision >= 0;
  }
  if (value.type === "native-region-brush-select") return "tilesetPath" in value && isProjectPath(value.tilesetPath)
    && /\.tkrtst$/i.test(value.tilesetPath);
  if (value.type === "browser-list" || value.type === "browser-read" || value.type === "read-project") return "path" in value && isProjectPath(value.path);
  if (value.type === "save" || value.type === "return-visit" || value.type === "settled") return true;
  if (value.type === "workbench-history") return "direction" in value && (value.direction === "undo" || value.direction === "redo");
  if (value.type === "import-as-scene") return true;
  if (value.type === "run-board-upgrade") return "operation" in value
    && (value.operation === "stacked-to-rotated" || value.operation === "tile-to-pixel" || value.operation === "pre-vector");
  if (value.type === "save-image") return "fileName" in value && typeof value.fileName === "string" && value.fileName !== ""
    && !/[\\/]/.test(value.fileName) && "bytes" in value && value.bytes instanceof Uint8Array;
  if (value.type === "preview") return !("request" in value) || value.request === undefined || isPreviewRequest(value.request);
  if (value.type === "visit" || value.type === "visit-reference") return "path" in value && typeof value.path === "string" && value.path !== "";
  if (value.type === "visit-source") return "path" in value && typeof value.path === "string" && value.path !== ""
    && "tile" in value && typeof value.tile === "number" && Number.isInteger(value.tile) && value.tile >= 1 && value.tile <= 65535;
  if (value.type === "set-initial-board") return "path" in value && typeof value.path === "string" && value.path !== "";
  if (value.type === "pick-asset") return "request" in value && isAssetPickRequest(value.request);
  if (value.type === "pick-tile-image") return true;
  if (value.type === "tile-destination") return "request" in value && isTileDestinationRequest(value.request);
  if (value.type === "tileset-sheet-grow") return "bitmapPath" in value && isProjectPath(value.bitmapPath)
    && "width" in value && typeof value.width === "number" && Number.isInteger(value.width)
    && "height" in value && typeof value.height === "number" && Number.isInteger(value.height);
  if (value.type === "tileset-sheet-brush") {
    if (!("bitmapPath" in value) || !isProjectPath(value.bitmapPath) || !("fileName" in value) || typeof value.fileName !== "string"
      || !("references" in value) || !Array.isArray(value.references) || value.references.length > 1600
      || !value.references.every((entry: unknown) => typeof entry === "string")
      || !("selection" in value) || typeof value.selection !== "object" || value.selection === null) return false;
    const selection = value.selection as Record<string, unknown>;
    return ["x0", "y0", "x1", "y1"].every((key) => typeof selection[key] === "number" && Number.isInteger(selection[key]));
  }
  if (value.type === "resolve-conflict") return "choice" in value && (value.choice === "keep-local" || value.choice === "reload");
  if (value.type === "animation-action") return "action" in value && ["commit", "list", "retry", "restore", "delete", "ignore"].includes(String(value.action))
    && (!("id" in value) || typeof value.id === "string")
    && (!("command" in value) || kindById("animation")?.isCommand(value.command) === true)
    && (!("bitmaps" in value) || Array.isArray(value.bitmaps) && value.bitmaps.every((entry: unknown) => typeof entry === "object" && entry !== null && "path" in entry && isProjectPath(entry.path) && "bytes" in entry && entry.bytes instanceof Uint8Array));
  return value.type === "edit" && "command" in value && typeof value.command === "object" && value.command !== null
    && (!("expectedRevision" in value) || typeof value.expectedRevision === "number" && Number.isSafeInteger(value.expectedRevision) && value.expectedRevision >= 0);
}

/** Extension-host snapshots are read-only to the webview; edits/save are requests routed through this proxy. */
export class RemoteDocument {
  private snapshot: BridgedSnapshot;
  readonly kind: string;
  readonly identity: BridgedSnapshot["identity"];
  readonly browserSession: BrowserSession;
  private readonly listeners = new Set<() => void>();
  private readonly saveLocks = new Set<number>();
  private readonly pendingEditResults = new Map<string, (result: ApplyResult) => void>();
  private readonly pendingSaves = new Map<string, (result: SaveResult) => void>();
  private readonly pendingResolutions = new Map<string, (result: ConflictResult) => void>();
  private readonly pendingHistory = new Map<string, (result: WorkbenchHistoryResult) => void>();
  private readonly pendingPreviews = new Map<string, (picture: BoardPicture) => void>();
  private readonly pendingVisits = new Map<string, (outcome: VisitOutcome) => void>();
  private readonly pendingReturns = new Map<string, (outcome: ReturnOutcome) => void>();
  private readonly pendingInitialBoards = new Map<string, (outcome: ReturnOutcome) => void>();
  private readonly pendingProjectReads = new Map<string, (result: PlatformResult<Uint8Array>) => void>();
  private readonly pendingPicks = new Map<string, (outcome: PickOutcome) => void>();
  private readonly pendingBrowserLists = new Map<string, (result: PlatformResult<readonly DirectoryEntry[]>) => void>();
  private readonly pendingBrowserReads = new Map<string, (result: PlatformResult<Uint8Array>) => void>();
  private readonly pendingImageSaves = new Map<string, (result: PlatformResult<boolean>) => void>();
  private readonly pendingAnimationActions = new Map<string, (result: AnimationActionResult) => void>();
  private readonly pendingImports = new Map<string, (result: PlatformResult<void>) => void>();
  private readonly pendingTileImagePicks = new Map<string, (result: PlatformResult<OutsideFile | null>) => void>();
  private readonly pendingTileDestinations = new Map<string, (result: PlatformResult<TileDestinationReview>) => void>();
  private readonly pendingSheetGrowth = new Map<string, (result: PlatformResult<CheckpointGroup>) => void>();
  private readonly pendingSheetBrushes = new Map<string, (result: PlatformResult<SavedTilesetSheetBrush>) => void>();
  private readonly pendingNativeBrushCreates = new Map<string, (result: PlatformResult<NativeRegionBrushCreation>) => void>();
  private readonly pendingNativeBrushSelects = new Map<string, (result: PlatformResult<void>) => void>();
  private readonly pendingCuration = new Map<string, (result: PlatformResult<CurationSnapshot>) => void>();
  private revisionValue: number;
  private readonly requestScope = globalThis.crypto.randomUUID();
  private nextRequest = 0;
  private readonly vscode: VscodeApi;
  readonly nativeRegionBrushAuthoring?: NativeRegionBrushAuthoring;
  /** The reviewed board import (ADR 0019 native-scene authoring), present only on a live document. */
  readonly importAsScene?: () => Promise<PlatformResult<void>>;
  readonly runUpgradeCommand?: (operation: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector") => void;
  readonly pickTileImage?: () => Promise<PlatformResult<OutsideFile | null>>;
  readonly tileDestination?: TileDestinationService;
  readonly growSheet?: TilesetSheetGrowthAction;
  readonly saveSheetBrush?: TilesetSheetBrushAction;
  readonly redo?: () => Promise<WorkbenchHistoryResult>;
  private readonly nativeBrushCancellations = new Map<string, (abandon?: boolean) => void>();
  readonly undo?: () => Promise<WorkbenchHistoryResult>;
  readonly curationPort?: TilesetCurationPort;
  /**
   * The edits the views of this document have accepted but not yet handed over (#2613). A view registers here; the
   * extension host's `settle` request waits for it, so a save or close never leaves a queued edit behind.
   */
  readonly pendingEdits: PendingEdits = createPendingEdits();
  private applyingBrowserState = false;

  /** The board-editor preferences the extension host last sent; a view reads them when it acts. */
  readonly boardPreferences: { get(): EditorPreferences; subscribe(listener: () => void): () => void };
  initialBoardPath: string | undefined;
  private preferences: EditorPreferences;
  private readonly preferenceListeners = new Set<() => void>();

  constructor(kind: string, snapshot: BridgedSnapshot, browserState: BrowserState, vscode: VscodeApi, preferences: EditorPreferences = DEFAULT_EDITOR_PREFERENCES, initialBoardPath?: string, live = true, saveLocks: readonly number[] = [], tileDestinationAvailable = false, revision = 0, curationAvailable = false) {
    for (const saveLock of saveLocks) this.saveLocks.add(saveLock);
    if (this.saveLocks.size > 0) this.pendingEdits.lock(true);
    this.preferences = preferences;
    this.boardPreferences = {
      get: () => this.preferences,
      subscribe: (listener) => { this.preferenceListeners.add(listener); return () => void this.preferenceListeners.delete(listener); },
    };
    this.kind = kind;
    this.snapshot = snapshot;
    this.identity = snapshot.identity;
    this.vscode = vscode;
    this.browserSession = createBrowserSession(browserState);
    this.initialBoardPath = initialBoardPath;
    this.revisionValue = revision;
    if (live && kind === "artwork-source") {
      this.nativeRegionBrushAuthoring = {
        revision: () => this.revisionValue,
        create: (request, signal) => this.requestNativeBrush(
          signal,
          this.pendingNativeBrushCreates,
          (requestId) => this.vscode.postMessage({ type: "native-region-brush-create", requestId, request }),
        ),
        select: (tilesetPath, signal) => this.requestNativeBrush(
          signal,
          this.pendingNativeBrushSelects,
          (requestId) => this.vscode.postMessage({ type: "native-region-brush-select", requestId, tilesetPath }),
        ),
      };
    }
    this.browserSession.subscribe((changes) => {
      if (!this.applyingBrowserState) this.vscode.postMessage({ type: "browser-context", changes });
    });
    if (live) this.importAsScene = () => this.requestImportAsScene();
    if (live && kind === "tileset") this.pickTileImage = () => this.requestPickTileImage();
    if (live && kind === "tileset" && tileDestinationAvailable) {
      this.tileDestination = (request) => {
        const requestId = `tile-destination-${++this.nextRequest}`;
        return new Promise((resolve) => {
          this.pendingTileDestinations.set(requestId, resolve);
          this.vscode.postMessage({ type: "tile-destination", requestId, request });
        });
      };
      this.growSheet = (bitmapPath, width, height) => {
        const requestId = `tileset-sheet-grow-${++this.nextRequest}`;
        return new Promise((resolve) => {
          this.pendingSheetGrowth.set(requestId, resolve);
          this.vscode.postMessage({ type: "tileset-sheet-grow", requestId, bitmapPath, width, height });
        });
      };
      this.saveSheetBrush = (bitmapPath, fileName, selection, references) => {
        const requestId = `tileset-sheet-brush-${++this.nextRequest}`;
        return new Promise((resolve) => {
          this.pendingSheetBrushes.set(requestId, resolve);
          this.vscode.postMessage({ type: "tileset-sheet-brush", requestId, bitmapPath, fileName, selection, references });
        });
      };
    }
    if (live && kind === "board") this.runUpgradeCommand = (operation) => {
      this.vscode.postMessage({ type: "run-board-upgrade", requestId: `upgrade-${++this.nextRequest}`, operation });
    };
    if (live && kind === "font") {
      this.undo = () => this.requestHistory("undo");
      this.redo = () => this.requestHistory("redo");
    }
    if (live && curationAvailable) this.curationPort = { dispatch: (request) => this.requestCuration(request) };
  }
  private requestCuration(request: CurationRequest): Promise<PlatformResult<CurationSnapshot>> {
    const requestId = `tileset-curation-${this.requestScope}-${++this.nextRequest}`;
    let resolve!: (result: PlatformResult<CurationSnapshot>) => void;
    const promise = new Promise<PlatformResult<CurationSnapshot>>((complete) => { resolve = complete; });
    this.pendingCuration.set(requestId, resolve);
    this.vscode.postMessage({ type: "tileset-curation", requestId, request });
    return promise;
  }
  private requestNativeBrush<T>(
    signal: ReadSignal,
    pending: Map<string, (result: PlatformResult<T>) => void>,
    send: (requestId: string) => void,
  ): Promise<PlatformResult<T>> {
    if (signal.aborted) return Promise.resolve(platformError("unavailable", "Native brush request was cancelled."));
    const requestId = `native-region-brush-${this.requestScope}-${++this.nextRequest}`;
    let resolvePromise!: (result: PlatformResult<T>) => void;
    const promise = new Promise<PlatformResult<T>>((resolve) => { resolvePromise = resolve; });
    const finish = (result: PlatformResult<T>): void => {
      signal.removeEventListener("abort", onAbort);
      pending.delete(requestId);
      this.nativeBrushCancellations.delete(requestId);
      resolvePromise(result);
    };
    pending.set(requestId, finish);
    let cancellationSent = false;
    const cancel = (abandon = false): void => {
      if (!cancellationSent) {
        cancellationSent = true;
        this.vscode.postMessage({ type: "native-region-brush-cancel", requestId });
      }
      if (abandon) finish(platformError("unavailable", "Native brush request was cancelled because its view was disposed."));
    };
    const onAbort = (): void => cancel();
    signal.addEventListener("abort", onAbort);
    this.nativeBrushCancellations.set(requestId, cancel);
    if (signal.aborted) finish(platformError("unavailable", "Native brush request was cancelled."));
    else send(requestId);
    return promise;
  }

  cancelNativeRegionBrushRequests(): void {
    for (const cancel of [...this.nativeBrushCancellations.values()]) cancel(true);
    for (const [requestId] of this.pendingCuration) {
      this.settle(this.pendingCuration, requestId, platformError("unavailable", "The curation webview was disposed."));
    }
  }

  private cancelNativeBrushRequests(): void {
    for (const cancel of [...this.nativeBrushCancellations.values()]) cancel();
  }

  private acceptRevision(revision: number): void {
    if (revision <= this.revisionValue) return;
    this.revisionValue = revision;
    this.cancelNativeBrushRequests();
    this.notify();
  }

  private settleNativeBrush<T>(pending: Map<string, (result: PlatformResult<T>) => void>, requestId: string, result: PlatformResult<T>): void {
    pending.get(requestId)?.(result);
  }

  getSnapshot(): BridgedSnapshot { return this.snapshot; }
  revision(): number { return this.revisionValue; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  apply(command: unknown, options?: ApplyOptions): Promise<ApplyResult> {
    const requestId = `edit-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingEditResults.set(requestId, resolve);
      this.vscode.postMessage({ type: "edit", command, requestId, ...options });
    });
  }
  readProject(projectId: string, path: string): Promise<PlatformResult<Uint8Array>> {
    if (projectId !== this.identity.projectId) return Promise.resolve(platformError("unavailable", "The document's project is unavailable."));
    const requestId = `read-project-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingProjectReads.set(requestId, resolve);
      this.vscode.postMessage({ type: "read-project", requestId, path });
    });
  }
  readonly animationAuthoring: AnimationAuthoring = {
    commitAnimation: (command, bitmaps) => this.animationAction("commit", undefined, command, bitmaps) as Promise<PlatformResult<CheckpointGroup>>,
    list: () => this.animationAction("list") as Promise<PlatformResult<readonly CheckpointEntry[]>>,
    retry: (id) => this.animationAction("retry", id) as Promise<PlatformResult<CheckpointGroup>>,
    restore: (id) => this.animationAction("restore", id) as Promise<PlatformResult<CheckpointGroup>>,
    ignoreHistory: () => this.animationAction("ignore") as Promise<PlatformResult<void>>,
    deleteGroup: (id) => this.animationAction("delete", id) as Promise<PlatformResult<void>>,
  };
  private animationAction(action: "commit" | "list" | "retry" | "restore" | "delete" | "ignore", id?: string, command?: AnimationCommand, bitmaps?: readonly AnimationBitmap[]): Promise<AnimationActionResult> {
    const requestId = `animation-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingAnimationActions.set(requestId, resolve);
      this.vscode.postMessage({ type: "animation-action", requestId, action, ...(id === undefined ? {} : { id }), ...(command === undefined ? {} : { command }), ...(bitmaps === undefined ? {} : { bitmaps }) });
    });
  }
  /** Ask the extension host to run the reviewed import of this board; the request carries no path, only its id. */
  private requestImportAsScene(): Promise<PlatformResult<void>> {
    const requestId = `import-as-scene-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingImports.set(requestId, resolve);
      this.vscode.postMessage({ type: "import-as-scene", requestId });
    });
  }
  private requestPickTileImage(): Promise<PlatformResult<OutsideFile | null>> {
    const requestId = `pick-tile-image-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingTileImagePicks.set(requestId, resolve);
      this.vscode.postMessage({ type: "pick-tile-image", requestId });
    });
  }
  save(): Promise<SaveResult> {
    const requestId = `save-${++this.nextRequest}`;
    this.snapshot = { ...this.snapshot, saving: true };
    this.notify();
    return new Promise((resolve) => {
      this.pendingSaves.set(requestId, resolve);
      this.vscode.postMessage({ type: "save", requestId });
    });
  }

  /** The board's picture, composed by the extension host from the project's files (the webview reads no files). */
  preview(request?: BoardPreviewRequest): Promise<BoardPicture> {
    const requestId = `preview-${++this.nextRequest}`;
    console.error("[editor-preview-trace] request-send", { requestId, path: this.identity.path, projectId: this.identity.projectId });
    return new Promise((resolve) => {
      this.pendingPreviews.set(requestId, resolve);
      this.vscode.postMessage({ type: "preview", requestId, ...(request === undefined ? {} : { request }) });
    });
  }
  saveImage(fileName: string, bytes: Uint8Array): Promise<PlatformResult<boolean>> {
    const requestId = `save-image-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingImageSaves.set(requestId, resolve);
      this.vscode.postMessage({ type: "save-image", requestId, fileName, bytes });
    });
  }

  browserList(path: string): Promise<PlatformResult<readonly DirectoryEntry[]>> {
    const requestId = `browser-list-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingBrowserLists.set(requestId, resolve);
      this.vscode.postMessage({ type: "browser-list", requestId, path });
    });
  }

  browserRead(path: string): Promise<PlatformResult<Uint8Array>> {
    const requestId = `browser-read-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingBrowserReads.set(requestId, resolve);
      this.vscode.postMessage({ type: "browser-read", requestId, path });
    });
  }

  /** Follow a link to the document at `path`; the extension host opens it in its own editor and remembers the way back. */
  visit(path: string, reference = false): Promise<VisitOutcome> {
    const requestId = `visit-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingVisits.set(requestId, resolve);
      this.vscode.postMessage({ type: reference ? "visit-reference" : "visit", requestId, path });
    });
  }

  /** Open a source (a `.tst`, a `.tbm`) and select its one-based tile; the extension host answers like any visit. */
  visitSource(path: string, tile: number): Promise<VisitOutcome> {
    const requestId = `visit-source-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingVisits.set(requestId, resolve);
      this.vscode.postMessage({ type: "visit-source", requestId, path, tile });
    });
  }

  returnFromVisit(): Promise<ReturnOutcome> {
    const requestId = `return-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingReturns.set(requestId, resolve);
      this.vscode.postMessage({ type: "return-visit", requestId });
    });
  }
  setInitialBoard(path: string): Promise<ReturnOutcome> {
    const requestId = `initial-board-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingInitialBoards.set(requestId, (outcome) => {
        if (outcome.ok) this.initialBoardPath = path;
        resolve(outcome);
        this.notify();
      });
      this.vscode.postMessage({ type: "set-initial-board", requestId, path });
    });
  }

  /** Let the user choose an asset for a field, through the extension host's own pick list. */
  pickAsset(request: AssetPickRequest): Promise<PickOutcome> {
    const requestId = `pick-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingPicks.set(requestId, resolve);
      this.vscode.postMessage({ type: "pick-asset", requestId, request });
    });
  }

  private requestHistory(direction: HistoryDirection): Promise<WorkbenchHistoryResult> {
    const requestId = `workbench-history-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingHistory.set(requestId, resolve);
      this.vscode.postMessage({ type: "workbench-history", direction, requestId });
    });
  }

  resolveConflict(choice: ConflictChoice): Promise<ConflictResult> {
    const requestId = `resolve-${++this.nextRequest}`;
    return new Promise((resolve) => {
      this.pendingResolutions.set(requestId, resolve);
      this.vscode.postMessage({ type: "resolve-conflict", choice, requestId });
    });
  }

  receive(message: BridgeMessage): void {
    if (message.type === "unlock") {
      if (this.saveLocks.delete(message.saveLock) && this.saveLocks.size === 0) this.pendingEdits.lock(false);
      return;
    }
    if (message.type === "settle") {
      const requestId = message.requestId;
      // A save locks text entry first, so nothing can be typed between what the settlement answers and what is written;
      // the host unlocks when the save is over.
      if (message.saveLock !== undefined) {
        this.saveLocks.add(message.saveLock);
        this.pendingEdits.lock(true);
      }
      // The hand-off answer stays `{ requestId }` when nothing refuses, so #2613's contract is unchanged; a refusal adds
      // its sentence for the provider to surface instead of saving around the field.
      void this.pendingEdits.settle(message.reason).then((outcome) => this.vscode.postMessage({
        type: "settled",
        requestId,
        ...(outcome.ok ? {} : { ok: false, kind: outcome.kind, message: outcome.message }),
      }));
      return;
    }
    if (message.type === "board-preferences") {
      this.preferences = message.preferences;
      for (const listener of [...this.preferenceListeners]) listener();
      return;
    }
    if (message.type === "browser-state") {
      this.applyingBrowserState = true;
      try {
        applyBrowserStatePatch(this.browserSession, message.changes);
      } finally {
        this.applyingBrowserState = false;
      }
      return;
    }
    if (message.type === "document-revision") {
      this.acceptRevision(message.revision);
      return;
    }
    if (message.type === "native-region-brush-create-result") {
      this.settleNativeBrush(this.pendingNativeBrushCreates, message.requestId, message.result);
      return;
    }
    if (message.type === "native-region-brush-select-result") {
      this.settleNativeBrush(this.pendingNativeBrushSelects, message.requestId, message.result);
      return;
    }
    if (message.type === "tileset-curation-result") {
      this.settle(this.pendingCuration, message.requestId, message.result);
      return;
    }
    if (message.type === "browser-list-result") {
      this.settle(this.pendingBrowserLists, message.requestId, message.result);
      return;
    }
    if (message.type === "browser-read-result") {
      this.settle(this.pendingBrowserReads, message.requestId, message.result);
      return;
    }
    if (message.type === "read-project-result") {
      this.settle(this.pendingProjectReads, message.requestId, message.result);
      return;
    }
    if (message.type === "animation-action-result") {
      this.settle(this.pendingAnimationActions, message.requestId, message.result);
      return;
    }
    if (message.type === "import-as-scene-result") {
      this.settle(this.pendingImports, message.requestId, message.result);
      return;
    }
    if (message.type === "save-image-result") {
      this.settle(this.pendingImageSaves, message.requestId, message.result);
      return;
    }
    if (message.type === "pick-tile-image-result") {
      this.settle(this.pendingTileImagePicks, message.requestId, message.result);
      return;
    }
    if (message.type === "tile-destination-result") {
      this.settle(this.pendingTileDestinations, message.requestId, message.result);
      return;
    }
    if (message.type === "tileset-sheet-grow-result") return void this.settle(this.pendingSheetGrowth, message.requestId, message.result);
    if (message.type === "tileset-sheet-brush-result") return void this.settle(this.pendingSheetBrushes, message.requestId, message.result);
    if (message.type === "preview-result") {
      const pending = this.pendingPreviews.has(message.requestId);
      this.settle(this.pendingPreviews, message.requestId, message.picture);
      console.error("[editor-preview-trace] response-received", { requestId: message.requestId, pending, settled: pending && !this.pendingPreviews.has(message.requestId) });
      return;
    }
    if (message.type === "visit-result") return void this.settle(this.pendingVisits, message.requestId, message.outcome);
    if (message.type === "return-result") return void this.settle(this.pendingReturns, message.requestId, message.outcome);
    if (message.type === "initial-board-result") return void this.settle(this.pendingInitialBoards, message.requestId, message.outcome);
    if (message.type === "pick-result") return void this.settle(this.pendingPicks, message.requestId, message.outcome);
    if (message.type === "initialize") return;
    // A source visit is a view instruction, not a document snapshot: the page's own listener selects the tile.
    if (message.type === "source-target") return;
    if (message.type === "workbench-history-result") return void this.settle(this.pendingHistory, message.requestId, message.result);
    if (message.type === "font-edit-result") return void this.settle(this.pendingEditResults, message.requestId, message.result);
    this.snapshot = message.type === "save-result" && !message.result.ok && message.snapshot.saveError === null
      ? { ...message.snapshot, saving: false, saveError: message.result.failure }
      : message.snapshot;
    if (message.type === "edit-result") this.settle(this.pendingEditResults, message.requestId, message.result);
    else if (message.type === "save-result") this.settle(this.pendingSaves, message.requestId, message.result);
    else if (message.type === "conflict-result") this.settle(this.pendingResolutions, message.requestId, message.result);
    this.notify();
  }

  private settle<T>(pending: Map<string, (result: T) => void>, requestId: string, result: T): void {
    const resolve = pending.get(requestId);
    if (resolve === undefined) return;
    pending.delete(requestId);
    resolve(result);
  }

  private notify(): void { for (const listener of this.listeners) listener(); }
}
