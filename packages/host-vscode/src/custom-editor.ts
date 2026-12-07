import { createTileDestinationService, growTilesetSheet, saveTilesetSheetBrush, withTilesetProjectWriteLock, type TileDestinationService, type TilesetArtDocument, type TilesetSheetBrushAction, type TilesetSheetGrowthAction } from "@tk-reawakened/editor-model";
import { boardPreviewRootForLayout, projectLayoutOwnerForDocumentPath, resolveReservedFolderPath, type ProjectLayout, createAnimationAuthoring, asAnimationDocument, asMainDocument, importSavedBoardAsScene, linkFor, projectLayoutOfMain, referencePath, type AnimationCommand, type AnimationBitmap, type CheckpointEntry, type CheckpointGroup, type CheckpointEnvironment, DEFAULT_EDITOR_PREFERENCES, createAssetPicker, createDocumentIdentity, createDocumentWorkspace, createVisits, kindForPath, previewBoard, previewTileBitmap, resolveDocumentPath, sameRevision, type AnyDocument, type BoardPicture, type BoardPreviewRequest, type ConflictChoice, type ConflictResult, type DocumentWorkspace, type EditorPreferences, type PickOutcome, type SaveResult, type Visits, type HistoryPolicy, type HistoryReason, type RevertOutcome, type SettleFailureKind, type SettleReason } from "@tk-reawakened/editor-model";
import type { AssetRoot } from "@tk-reawakened/editor-model";
import { platformOk, platformError, type Capability, type DialogService, type FileSystemService, type OutsideFile, type PlatformResult } from "@tk-reawakened/platform-services";
import { createBrowserSession, type BrowserSession } from "@tk-reawakened/editor-ui/browser-session";
import { decodeBackup, encodeBackup, recoverDocument, resolveRecoveryConflict } from "./document-backup.ts";
import { handleEditorHostRequest, isEditorHostRequest, isNativeVisitPath, scopeEditorHostRequest, type AssetPickRequest, type BridgedDocument, type BridgeMessage, type ReturnOutcome, type VisitOutcome } from "./document-bridge.ts";
import type { CurationExternalDocument, CurationPendingState, ProjectLayoutOwner, TilesetCurationPort } from "@tk-reawakened/editor-model";
import { createSceneBuildOwnershipReader, createWorkspaceSceneInputCheck } from "@tk-reawakened/editor-model";
import { revalidateVscodeNativeRegionBrushCreation } from "./native-region-brush-recovery.ts";
import { handleTilesetCurationBridgeRequest } from "./tileset-curation-bridge.ts";
import { createVscodeTilesetCurationReceiver, releaseVscodeTilesetCurationPort, resolveVscodeCurationOwner } from "./tileset-curation-host.ts";

/**
 * The custom editor of every registered document kind (ADR 0026) without the `vscode` module: the provider methods VS Code's workbench calls, written
 * against a small port so the same code runs in the extension and in the host conformance suite. VS Code owns the
 * workbench (undo stack, dirty marker, Save As and close dialogs, hot exit); this provider keeps one `editor-model`
 * document per file in the extension host and answers the workbench's calls (ADR 0022 D2, AD-19).
 */

export type ProjectOwner = { readonly mainPath: string | null; readonly layout: ProjectLayout };
export async function owningProjectOwner(fs: FileSystemService, projectId: string, path: string, selectedMain?: string): Promise<ProjectOwner | null> {
  const mainFolder = await resolveReservedFolderPath(fs, "Main");
  if (mainFolder.failure !== null) return null;
  const listing = await fs.list(mainFolder.path);
  if (!listing.ok) return null;
  const mainPaths = new Set<string>();
  if (selectedMain !== undefined) mainPaths.add(selectedMain);
  for (const entry of listing.value) {
    if (entry.kind === "file" && /\.gam$/i.test(entry.name)) mainPaths.add(`${mainFolder.path}/${entry.name}`);
  }
  const owners = await Promise.all([...mainPaths].map(async (mainPath) => ({
    mainPath,
    layout: await projectLayoutOfMain(fs, projectId, mainPath),
  })));
  return projectLayoutOwnerForDocumentPath(path, owners) ?? null;
}

/** Find the document's declared game from only the Main folder, so nested reserved names cannot change ownership. */
export async function owningProjectLayout(fs: FileSystemService, projectId: string, path: string, selectedMain?: string): Promise<ProjectLayout> {
  return (await owningProjectOwner(fs, projectId, path, selectedMain))?.layout ?? { projectFolder: "" };
}
/** The most writes one VS Code save makes while edits keep arriving during them (see `GameDocument.save`). */
const SAVE_ROUNDS = 3;
let nextWebviewEditScope = 0;

/** How long a save waits for a webview to hand over edits it has accepted before it refuses to save (see `GameDocument.settleViews`). */
const DEFAULT_SETTLE_TIMEOUT_MS = 10_000;

function defaultSettleTimer(onExpire: () => void): { cancel(): void } {
  const timer = setTimeout(onExpire, DEFAULT_SETTLE_TIMEOUT_MS);
  return { cancel: () => clearTimeout(timer) };
}
function newRecoveryHistoryId(): string {
  return globalThis.crypto.randomUUID();
}

function sameRecoveryBytes(left: Uint8Array | null, right: Uint8Array | null): boolean {
  return left === null || right === null
    ? left === right
    : left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);
}

function sameRecoverySnapshot(left: ReturnType<typeof decodeBackup>, right: ReturnType<typeof decodeBackup>): boolean {
  if (!sameRecoveryBytes(left.bytes, right.bytes)
    || (left.owner === null) !== (right.owner === null)
    || (left.owner !== null && right.owner !== null
      && (left.owner.projectId !== right.owner.projectId || left.owner.path !== right.owner.path))) return false;
  const leftHeld = Object.keys(left.held).sort();
  const rightHeld = Object.keys(right.held).sort();
  if (leftHeld.length !== rightHeld.length || leftHeld.some((field, index) => field !== rightHeld[index])) return false;
  if (leftHeld.some((field) => left.held[field]!.text !== right.held[field]!.text
    || left.held[field]!.message !== right.held[field]!.message)) return false;
  if (left.pending === null || right.pending === null) return left.pending === right.pending;
  const a = left.pending;
  const b = right.pending;
  return a.path === b.path
    && a.groupId === b.groupId
    && a.authorityExactAtBackup === b.authorityExactAtBackup
    && sameRecoveryBytes(a.acceptedBuffer, b.acceptedBuffer)
    && sameRecoveryBytes(a.reviewedDisk, b.reviewedDisk)
    && sameRecoveryBytes(a.priorUnreceiptedBuffer, b.priorUnreceiptedBuffer);
}
type ReviewedRevertRequest = {
  readonly run: () => Promise<RevertOutcome>;
  readonly started: Promise<void>;
  readonly completed: Promise<void>;
  readonly markStarted: () => void;
  readonly markCompleted: () => void;
  callbackStarted: boolean;
  result: RevertOutcome | null;
  failure: Error | null;
};

function reviewedRevertRequest(run: () => Promise<RevertOutcome>): ReviewedRevertRequest {
  let resolveStarted!: () => void;
  let resolveCompleted!: () => void;
  let started = false;
  let completed = false;
  const request: ReviewedRevertRequest = {
    run,
    started: new Promise<void>((resolve) => { resolveStarted = resolve; }),
    completed: new Promise<void>((resolve) => { resolveCompleted = resolve; }),
    markStarted: () => {
      if (started) return;
      started = true;
      request.callbackStarted = true;
      resolveStarted();
    },
    markCompleted: () => {
      if (completed) return;
      completed = true;
      resolveCompleted();
    },
    callbackStarted: false,
    result: null,
    failure: null,
  };
  return request;
}

export interface UriLike {
  readonly path: string;
}
export class RecoveryCleanupPendingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryCleanupPendingError";
  }
}

/** A workspace folder: the project of every document below it (ADR 0022 D1.1). */
export interface WorkspaceFolderLike<Uri extends UriLike> {
  readonly uri: Uri;
  /** The folder's URI as a string: the project handle. */
  readonly key: string;
}

/** What the provider needs from VS Code. `extension.ts` binds it to the `vscode` API. */
export interface GameEditorPort<Uri extends UriLike> {
  readonly capabilities: readonly Capability[];
  folderOf(uri: Uri): WorkspaceFolderLike<Uri> | undefined;
  fileSystem(folder: WorkspaceFolderLike<Uri>): FileSystemService;
  canWriteProject?(folder: WorkspaceFolderLike<Uri>): boolean;
  /** The folder's `dialogs`. The workbench asks its own questions on close and Save As, so the provider never shows one. */
  dialogs(folder: WorkspaceFolderLike<Uri>): DialogService;
  saveImage?(folder: WorkspaceFolderLike<Uri>, fileName: string, bytes: Uint8Array): Promise<PlatformResult<boolean>>;
  /** Hot-exit backups live outside the workspace, at a location VS Code gives. */
  readBackup(id: string): Promise<Uint8Array>;
  writeBackup(destination: Uri, bytes: Uint8Array): Promise<string>;
  deleteBackup(destination: Uri): Promise<void>;
  /** Durable fallback keyed by project, URI, and live editor branch; the single-reader form supports pre-branch hosts. */
  readRefusedRevertBackup?(uri: Uri, projectId: string): Promise<{ readonly bytes: Uint8Array; readonly legacy: boolean } | undefined>;
  readRefusedRevertBackups?(uri: Uri, projectId: string): Promise<readonly { readonly bytes: Uint8Array; readonly legacy: boolean }[]>;
  writeRefusedRevertBackup?(uri: Uri, projectId: string, historyId: string, bytes: Uint8Array, cleanupLegacy: boolean): Promise<void>;
  /** Delete only the exact recovered bytes; concurrent writers may have advanced this branch since it was read. */
  discardRefusedRevertBackup?(uri: Uri, projectId: string, expectedSnapshot: Uint8Array): Promise<void>;
  /** Whether a recovered native backup is covered by an explicit discard marker. */
  isRefusedRevertSnapshotDiscarded?(uri: Uri, projectId: string, backup: Uint8Array): Promise<boolean>;
  /** Retire one exact branch after it has been durably superseded or migrated. */
  deleteRefusedRevertBackup?(uri: Uri, projectId: string, historyId: string | null, expectedBytes: Uint8Array): Promise<void>;
  deleteLegacyRefusedRevertBackup?(uri: Uri, expectedBytes: Uint8Array): Promise<void>;
  /** Save the unselected recovery source as a standalone file before resolving incomparable backups. */
  saveRecoveryAlternative?(uri: Uri, source: "curation-journal" | "workbench-backup", bytes: Uint8Array, suffix?: string): Promise<Uri | undefined>;
  /** Schedule a dirty notification after VS Code registers a journal-only recovered custom document. */
  scheduleAfterCustomDocumentOpen?(callback: () => void): void;
  /** Native text documents live outside the shared model workspace; replacement/removal must refuse while one is open. */
  isTextDocumentOpen?(uri: Uri): boolean;
  hasDirtyTextDocument?(uri: Uri): boolean;
  isCustomDocumentOpen?(uri: Uri): boolean;
  /** Snapshot and restore a normal VS Code text editor through its native buffer and undo stack. */
  nativeTextDocument?(uri: Uri): Promise<{ readonly bytes: Uint8Array; readonly dirty: boolean } | null>;
  restoreNativeTextDocument?(uri: Uri, bytes: Uint8Array | null, expected: Uint8Array | null, groupId: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string } | null>;
  curationExternalDocuments?(folder: WorkspaceFolderLike<Uri>): readonly CurationExternalDocument[];
  openEditor(uri: Uri): Promise<void>;
  saveEditor(uri: Uri): Promise<Uri | undefined>;
  /** A structural replacement dirties the workbench without adding an Undo entry. */
  markContentChanged?(document: GameDocument<Uri>): void;
  /** Reassert the custom-editor dirty marker after VS Code finishes its native Revert dispatch. */
  scheduleAfterNativeRevert?(callback: () => void): void;
  /** Surface a refused native Revert, whose callback rejection VS Code does not await. */
  reportError?(message: string): void;
  /** The URI of the project-relative `path` in `folder`. */
  uriFor(folder: WorkspaceFolderLike<Uri>, path: string): Uri;
  readonly createCurationPort?: (options: { readonly fs: FileSystemService; readonly projectId: string; readonly workspace: DocumentWorkspace; readonly owner: { readonly mainPath: string; readonly projectFolder: string }; readonly resolveOwner: (path: string) => Promise<ProjectLayoutOwner | null>; readonly isCurrent: () => boolean; readonly externalDocuments: () => readonly CurationExternalDocument[] }) => TilesetCurationPort;
  /**
   * Open the document at `uri` in an editor, as the workbench does for the file's own editor (a linked visit, a return,
   * the Game view). The workbench then asks the provider for the custom document, so the provider never opens a model for
   * a document the workbench is about to open (one model per identity, ADR 0022 D1.2).
   */
  runCustomDocumentRevert?(uri: Uri): Promise<void>;
  /** Run native history only for the active custom-editor tab. */
  runWorkbenchHistory?(uri: Uri, direction: "undo" | "redo"): Promise<boolean>;
  /** Dispatch a reviewed board-upgrade command from its live editor surface. */
  runBoardUpgrade?(uri: Uri, operation: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector"): Promise<void>;
  /** The board-editor preferences (T-33) in force in `folder`, from the host's own settings; the catalogue's defaults when the port gives none. */
  boardPreferences?(folder: WorkspaceFolderLike<Uri>): EditorPreferences;
  /** Call `listener` when the settings that make `boardPreferences` change; the returned handle stops it. */
  watchBoardPreferences?(folder: WorkspaceFolderLike<Uri>, listener: () => void): { dispose(): void };
  /**
   * Start the bound on a save's wait for a webview to hand over the edits it has accepted (#2613): `onExpire` is called
   * when the wait has lasted too long, and `cancel` stops it. A ten-second timer when the port gives none; a test
   * supplies a timer it expires by hand, so no proof depends on elapsed time.
   */
  startSettleTimer?(onExpire: () => void): { cancel(): void };
  /**
   * VS Code does not tell a custom editor why it is saving (ADR 0022 D12.10 item 3). When `files.autoSave` is
   * `afterDelay` for `uri`, this is its delay in milliseconds; otherwise `null`. A save is recorded as `auto` only when
   * this is not `null` and it arrives within that delay plus one second of the document's last accepted edit.
   */
  autoSaveDelayMs?(uri: Uri): number | null;
  /** `files.autoSave` for `uri`, so a save can be told from the author's own (#3385); `"off"` when the port gives none. */
  autoSaveMode?(uri: Uri): "off" | "afterDelay" | "onFocusChange" | "onWindowChange";
  /** The retention settings in force for `folder` (D12.8); the user's values only, never a workspace's (D6.3). */
  historyPolicy?(folder: WorkspaceFolderLike<Uri>): HistoryPolicy;
  /** The current time in milliseconds; `Date.now` when the port gives none. A test supplies its own so no proof depends on elapsed time. */
  now?(): number;
  /** Show a pick list and resolve with the chosen item's id, or `undefined` when the user dismisses it. */
  quickPick(items: readonly { readonly id: string; readonly label: string; readonly description?: string }[], placeholder: string): Promise<string | undefined>;
}

/** One undoable edit, as VS Code's `CustomDocumentEditEvent` carries it. */
export interface GameEditEvent<Uri extends UriLike> {
  readonly document: GameDocument<Uri>;
  readonly label: string;
  undo(): void;
  redo(): void;
}
type DocumentChangeEvent = { readonly document: { readonly model: { readonly kind: string } } };

/** Give one registered custom-editor view type only the edits for its document kinds. */
export function eventsForDocumentKind<Event extends DocumentChangeEvent>(
  source: (listener: (event: Event) => unknown) => { dispose(): void },
  kinds: readonly string[],
): (listener: (event: Event) => unknown) => { dispose(): void } {
  return (listener) => source((event) => {
    if (kinds.includes(event.document.model.kind)) listener(event);
  });
}

/** The document kinds each custom-editor manifest view type is permitted to dirty. */
export const DOCUMENT_KINDS_BY_VIEW_TYPE = {
  "tkr.gameSettings": ["main", "character", "item", "skin"],
  "tkr.board": ["board"],
  "tkr.tileset": ["tileset"],
  "tkr.tileBitmap": ["tile-bitmap"],
  "tkr.font": ["font"],
  "tkr.animation": ["animation"],
  "tkr.battleData": ["special-move", "status-effect", "battle-background"],
} as const;

/** Artwork sources use VS Code's native TextDocument rather than this binary custom-document event stream. */
export const NATIVE_ARTWORK_SOURCE_VIEW_TYPE = "tkr.artworkSource" as const;

/** What a webview panel gives the provider. */
export interface WebviewPort {
  postMessage(message: BridgeMessage): PromiseLike<boolean>;
  onDidReceiveMessage(listener: (message: unknown) => unknown): { dispose(): void };
  onDidDispose(listener: () => void): { dispose(): void };
}

/** What either host route of the reviewed board import supplies: the shared service, the live board's settled state and the open route for the scene. */
export interface BoardImportHost {
  readonly fs: Pick<FileSystemService, "list" | "read" | "write">;
  readonly dialogs: Pick<DialogService, "ask">;
  readonly projectId: string;
  readonly boardPath: string;
  /** Hand over every edit a live view accepted; a message says why that could not be confirmed. */
  settle(): Promise<string | null>;
  /** True while the live board has unsaved work, is saving, or waits on a change made on disk. */
  pendingEdits(): boolean;
  /** Open the created scene in the editor the workbench has for it. */
  openScene(path: string): Promise<void>;
}

/**
 * Prepare the reviewed import of one saved board and open the scene it creates
 * (docs/spec/formats/native-scene.md#import-from-a-board-to-a-scene). A cancelled review writes nothing and is not an
 * error. A scene that was created but could not be opened is an error saying so; the file is not removed.
 */
export async function importBoardScene(host: BoardImportHost): Promise<PlatformResult<string | null>> {
  const unsettled = await host.settle();
  if (unsettled !== null) return platformError("unavailable", `Could not import ${host.boardPath}: ${unsettled}. Nothing was written.`);
  const result = await importSavedBoardAsScene({
    fs: host.fs,
    dialogs: host.dialogs,
    projectId: host.projectId,
    boardPath: host.boardPath,
    hasPendingEdits: host.pendingEdits,
  });
  if (!result.ok || result.value === null) return result;
  try {
    await host.openScene(result.value);
  } catch (error) {
    return platformError("io-error", `${result.value} was created, but it could not be opened: ${error instanceof Error ? error.message : String(error)}`);
  }
  return result;
}

/** VS Code's `CustomDocument` for one document of a registered kind (a `.gam`, a `.brd`): the extension host's model and the bridge to its webviews. */
export class GameDocument<Uri extends UriLike> implements BridgedDocument {
  readonly uri: Uri;
  readonly model: AnyDocument;
  readonly capabilities: readonly Capability[];
  readonly browserSession: BrowserSession;
  readonly curationPort?: TilesetCurationPort;
  readonly #workspace: DocumentWorkspace;
  readonly #fs: FileSystemService;
  readonly #previewRoot: AssetRoot;
  readonly #navigation: DocumentNavigation<Uri>;
  readonly #port: GameEditorPort<Uri>;
  readonly #fire: (event: GameEditEvent<Uri>) => void;
  /** Runs when the workbench disposes this document, so the provider forgets the open route to it. */
  readonly #onDispose: () => void;
  /** The webviews showing this document: each can be asked to hand over the edits it has accepted (#2613). */
  readonly #views = new Set<SettleTarget>();
  /** The one-based tile the latest source visit asked for, kept for a view that is created later. */
  #sourceTile: number | null;
  #destinationAuthority: { readonly projectFolder: string; readonly service: TileDestinationService } | undefined;
  #nextSettle = 0;
  /** How many `saveCustomDocument` calls have finished, and the last one's result. */
  #explicitSaves = 0;
  #saves = 0;
  #lastSave: SaveResult = { ok: true };
  /** When the document's latest accepted edit arrived and which edit that was, to tell an autosave from an explicit Save. */
  #lastEditAt = 0;
  #lastHead: string | null = null;
  /** Explicit Save commands from this editor's own Save button that have not finished; their saves are never `auto`. */
  #restoreGroupId: string | null = null;
  #reviewedSave: (() => Promise<SaveResult>) | null = null;
  #reviewedRevert: ReviewedRevertRequest | null = null;
  #nativeRevertCallbackDelivered = false;
  get nativeRevertCallbackDelivered(): boolean { return this.#nativeRevertCallbackDelivered; }
  async runInsideDeliveredNativeRevert<Result>(run: () => Promise<Result>): Promise<Result> {
    this.#nativeRevertCallbackDelivered = true;
    try {
      return await run();
    } finally {
      this.#nativeRevertCallbackDelivered = false;
    }
  }
  #hasNativeUndoRedoEntries = false;
  /**
   * The hot-exit backup VS Code last asked for, until it deletes it. VS Code schedules backups from edit events, and a
   * continued typing gesture fires none (ADR 0022 D16.2), so the provider refreshes this one itself (D16.4).
   */
  #backup: Uri | null = null;
  #backupQueue: Promise<void> = Promise.resolve();
  #backupDirty = false;
  // Native Revert may dispose its last backup after the refused callback; re-mark dirty after that disposal completes.
  #reassertDirtyAfterBackupDelete = false;
  #hasRefusedRevertBackup = false;
  #legacyRefusedRevertBackup = false;
  #legacyRefusedRevertBackupBytes: Uint8Array | null = null;
  #lastRefusedRevertBackupBytes: Uint8Array | null = null;
  #supersededRefusedRevertBackups: { readonly bytes: Uint8Array; readonly legacy: boolean; readonly historyId: string | null }[] = [];
  #refusedRevertBackupQueue: Promise<void> = Promise.resolve();
  #refusedRevertBackupWriteScheduled = false;
  #refusedRevertBackupWriteAgain = false;
  #recoveryBackupRevision = 0;
  // Recovery order belongs to this live editor branch; restored snapshots always fork a fresh identity.

  #recoveryHistoryId: string;
  #now(): number {
    return this.#port.now?.() ?? Date.now();
  }

  #saveReason(): HistoryReason {
    if (this.#explicitSaves > 0) return "manual";
    const delay = this.#port.autoSaveDelayMs?.(this.uri) ?? null;
    return delay !== null && this.#now() - this.#lastEditAt <= delay + 1000 ? "auto" : "manual";
  }

  /**
   * How to treat a field the author is still typing in when VS Code saves this document without saying why
   * (`saveCustomDocument(document, cancellation)` carries no reason). Only one case is certain: with `files.autoSave` off
   * every save is the author's (Save, Save All, a save-on-close), so the field is applied or refused with its reason.
   * With any autosave on, a timer or focus change can fire at any moment, including late or right after the setting is
   * switched on, and the author's own save looks the same; no timing rule can tell them apart, so the save is a `guard`:
   * no text is applied mid-gesture (D11.2), and a field still holding text fails the save before anything is written, so
   * VS Code keeps the document unsaved and a close asks instead of losing the text. Nothing is ever written while the save
   * is reported as failed: VS Code's save point and the file on disk must stay the same version, or an Undo back to the
   * save point would show a document that disagrees with its file.
   */
  #settleReason(): "explicit" | "guard" {
    if (this.#explicitSaves > 0) return "explicit";
    return (this.#port.autoSaveMode?.(this.uri) ?? "off") === "off" ? "explicit" : "guard";
  }
  get recoveryBackupRevision(): number { return this.#recoveryBackupRevision; }
  get recoveryHistoryId(): string { return this.#recoveryHistoryId; }
  get recoveryJournalWasLegacy(): boolean { return this.#legacyRefusedRevertBackup; }
  #advanceRecoveryBackupRevision(): void {
    this.#recoveryBackupRevision = Math.max(this.#recoveryBackupRevision + 1, this.model.editRevision);
  }
  #recordRecoveryBackupChange(): void {
    this.#advanceRecoveryBackupRevision();
    void this.refreshRefusedRevertBackup().catch((error) => this.#port.reportError?.(`Could not refresh the retained Revert recovery copy for ${this.model.identity.path}: ${error instanceof Error ? error.message : String(error)}. Newer edits may not survive a restart.`));
  }

  constructor(uri: Uri, model: AnyDocument, workspace: DocumentWorkspace, fs: FileSystemService, navigation: DocumentNavigation<Uri>, port: GameEditorPort<Uri>, fire: (event: GameEditEvent<Uri>) => void, browserSession: BrowserSession, onDispose: () => void = () => undefined, sourceTile: number | null = null, layout: ProjectLayout = { projectFolder: "" }, curationPort?: TilesetCurationPort, recoveryBackupRevision: number | null = null) {
    this.uri = uri;
    this.model = model;
    this.capabilities = port.capabilities;
    this.browserSession = browserSession;
    this.#workspace = workspace;
    this.#fs = fs;
    this.#previewRoot = boardPreviewRootForLayout(layout);
    this.#navigation = navigation;
    this.#port = port;
    this.#fire = fire;
    this.#onDispose = onDispose;
    this.#sourceTile = sourceTile;
    if (curationPort !== undefined) this.curationPort = curationPort;
    this.#recoveryBackupRevision = Math.max(model.editRevision, recoveryBackupRevision ?? 0);
    this.#recoveryHistoryId = newRecoveryHistoryId();
    this.#lastHead = model.getSnapshot().edits.at(-1)?.editId ?? null;
    model.subscribe(() => {
      const head = model.getSnapshot().edits.at(-1)?.editId ?? null;
      if (head !== this.#lastHead) {
        this.#lastHead = head;
        this.#lastEditAt = this.#now();
      }
    });
  }

  async runHistory(direction: "undo" | "redo"): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
    // Native history invokes the edit event's undo/redo callback; never move the model cursor ahead of it.
    if (await this.#port.runWorkbenchHistory?.(this.uri, direction)) return { ok: true };
    return { ok: false, message: "Focus this bitmap font's editor to use Undo or Redo." };
  }

  /** Native edit events remain in VS Code's history after save and Undo; only disposing this adapter retires them. */
  hasNativeUndoRedoEntries(): boolean { return this.#hasNativeUndoRedoEntries; }

  /** Refuse only structural replacement that would strand this adapter's existing native Undo/Redo entries. */
  curationHistoryRefusal(): string | null {
    return this.#hasNativeUndoRedoEntries
      ? `${this.model.identity.path} has existing native Undo/Redo history; close this editor before structural curation publication.`
      : null;
  }

  /** Hand an accepted edit to VS Code's undo stack; VS Code undoes it by its `editId` (AD-19). */
  didEdit(editId: string): void {
    this.#recordRecoveryBackupChange();
    this.#hasNativeUndoRedoEntries = true;
    const label = this.model.getSnapshot().edits.find((edit: { readonly editId: string; readonly label: string }) => edit.editId === editId)?.label ?? "Edit";
    this.#fire({
      document: this,
      label,
      undo: () => { this.model.undo(editId); this.#recordRecoveryBackupChange(); },
      redo: () => { this.model.redo(editId); this.#recordRecoveryBackupChange(); },
    });
  }

  /** Report structural acceptance as dirty, without putting that replacement in native Undo. */
  didAcceptCuration(): void {
    this.#recordRecoveryBackupChange();
    this.#port.markContentChanged?.(this);
  }
  /** Preserve accepted curation bytes before a refused native Revert can lose the workbench's backup. */
  async restoreDirtyAfterRefusedNativeRevert(message: string): Promise<void> {
    this.#advanceRecoveryBackupRevision();
    this.#reassertDirtyAfterBackupDelete = true;
    const pending = this.#workspace.curationPending(this.model.identity.path);
    let refusalMessage = message;
    if (pending !== null && this.#port.writeRefusedRevertBackup !== undefined) {
      this.#hasRefusedRevertBackup = true;
      try {
        await this.refreshRefusedRevertBackup();
      } catch (error) {
        refusalMessage += ` The accepted buffer could not be retained for restart: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    const mark: () => void = () => this.#port.markContentChanged?.(this);
    if (this.#port.scheduleAfterNativeRevert === undefined) mark();
    else this.#port.scheduleAfterNativeRevert(mark);
    this.#port.reportError?.(refusalMessage);
  }
  noteRefusedRevertBackup(
    legacy = false,
    revision?: number,
    legacyBytes: Uint8Array | null = null,
    supersededCopies: readonly { readonly bytes: Uint8Array; readonly legacy: boolean; readonly historyId: string | null }[] = [],
  ): void {
    this.#hasRefusedRevertBackup = true;
    this.#legacyRefusedRevertBackup ||= legacy;
    if (legacy && legacyBytes !== null) this.#legacyRefusedRevertBackupBytes = legacyBytes.slice();
    this.#supersededRefusedRevertBackups = supersededCopies.map((copy) => ({ ...copy, bytes: copy.bytes.slice() }));
    this.#recoveryBackupRevision = Math.max(this.#recoveryBackupRevision, this.model.editRevision, revision ?? 0);
  }
  async #retireSupersededRefusedRevertBackups(): Promise<void> {
    for (const copy of this.#supersededRefusedRevertBackups) {
      if (copy.legacy) {
        await this.#port.deleteLegacyRefusedRevertBackup?.(this.uri, copy.bytes);
      } else {
        await this.#port.deleteRefusedRevertBackup?.(this.uri, this.model.identity.projectId, copy.historyId, copy.bytes);
      }
    }
    this.#supersededRefusedRevertBackups = [];
  }
  async refreshRefusedRevertBackup(): Promise<void> {
    if (!this.#hasRefusedRevertBackup) return;
    const pending = this.#workspace.curationPending(this.model.identity.path);
    if (pending === null) {
      await this.clearRefusedRevertBackup();
      return;
    }
    const write = this.#port.writeRefusedRevertBackup;
    if (write === undefined) return;
    this.#refusedRevertBackupWriteAgain = true;
    if (!this.#refusedRevertBackupWriteScheduled) {
      this.#refusedRevertBackupWriteScheduled = true;
      const update = this.#refusedRevertBackupQueue.catch(() => undefined).then(async () => {
        try {
          do {
            this.#refusedRevertBackupWriteAgain = false;
            if (!this.#hasRefusedRevertBackup) return;
            const latestPending = this.#workspace.curationPending(this.model.identity.path);
            if (latestPending === null) {
              if (this.#lastRefusedRevertBackupBytes !== null && this.#port.deleteRefusedRevertBackup !== undefined) {
                await this.#port.deleteRefusedRevertBackup(this.uri, this.model.identity.projectId, this.#recoveryHistoryId, this.#lastRefusedRevertBackupBytes);
              }
              if (this.#legacyRefusedRevertBackupBytes !== null && this.#port.deleteLegacyRefusedRevertBackup !== undefined) {
                await this.#port.deleteLegacyRefusedRevertBackup(this.uri, this.#legacyRefusedRevertBackupBytes);
                this.#legacyRefusedRevertBackupBytes = null;
              }
              await this.#retireSupersededRefusedRevertBackups();
              this.#hasRefusedRevertBackup = false;
              this.#legacyRefusedRevertBackup = false;
              return;
            }
            const legacyJournal = this.#legacyRefusedRevertBackup;
            const bytes = encodeBackup(this.model, latestPending, this.#recoveryBackupRevision, legacyJournal, this.#recoveryHistoryId);
            await write(this.uri, this.model.identity.projectId, this.#recoveryHistoryId, bytes, false);
            this.#lastRefusedRevertBackupBytes = bytes;
            if (legacyJournal && this.#legacyRefusedRevertBackupBytes !== null
              && this.#port.deleteLegacyRefusedRevertBackup !== undefined) {
              await this.#port.deleteLegacyRefusedRevertBackup(this.uri, this.#legacyRefusedRevertBackupBytes);
              this.#legacyRefusedRevertBackupBytes = null;
              this.#legacyRefusedRevertBackup = false;
              const refreshedBytes = encodeBackup(this.model, latestPending, this.#recoveryBackupRevision, false, this.#recoveryHistoryId);
              await write(this.uri, this.model.identity.projectId, this.#recoveryHistoryId, refreshedBytes, false);
              this.#lastRefusedRevertBackupBytes = refreshedBytes;
            }
          } while (this.#refusedRevertBackupWriteAgain);
        } finally {
          this.#refusedRevertBackupWriteScheduled = false;
        }
      });
      this.#refusedRevertBackupQueue = update;
    }
    await this.#refusedRevertBackupQueue;
  }
  createRefusedRevertBackupSnapshot(pending: CurationPendingState): Uint8Array {
    return encodeBackup(this.model, pending, this.#recoveryBackupRevision, this.#legacyRefusedRevertBackup, this.#recoveryHistoryId);
  }
  async discardRefusedRevertBackupSnapshot(snapshot: Uint8Array): Promise<void> {
    await this.#port.discardRefusedRevertBackup?.(this.uri, this.model.identity.projectId, snapshot);
  }
  async clearRefusedRevertBackup(): Promise<void> {
    if (!this.#hasRefusedRevertBackup) return;
    const clear = this.#refusedRevertBackupQueue.catch(() => undefined).then(async () => {
      if (this.#workspace.curationPending(this.model.identity.path) !== null) return;
      this.#refusedRevertBackupWriteAgain = false;
      if (this.#lastRefusedRevertBackupBytes !== null && this.#port.deleteRefusedRevertBackup !== undefined) {
        await this.#port.deleteRefusedRevertBackup(this.uri, this.model.identity.projectId, this.#recoveryHistoryId, this.#lastRefusedRevertBackupBytes);
      }
      if (this.#workspace.curationPending(this.model.identity.path) !== null) return;
      if (this.#legacyRefusedRevertBackupBytes !== null && this.#port.deleteLegacyRefusedRevertBackup !== undefined) {
        await this.#port.deleteLegacyRefusedRevertBackup(this.uri, this.#legacyRefusedRevertBackupBytes);
        this.#legacyRefusedRevertBackupBytes = null;
      }
      if (this.#workspace.curationPending(this.model.identity.path) !== null) return;
      await this.#retireSupersededRefusedRevertBackups();
      if (this.#workspace.curationPending(this.model.identity.path) !== null) return;
      this.#hasRefusedRevertBackup = false;
      this.#refusedRevertBackupWriteAgain = false;
      this.#legacyRefusedRevertBackup = false;
      this.#legacyRefusedRevertBackupBytes = null;
      this.#lastRefusedRevertBackupBytes = null;
    });
    this.#refusedRevertBackupQueue = clear;
    try {
      await clear;
      if (this.#workspace.curationPending(this.model.identity.path) !== null) {
        this.#hasRefusedRevertBackup = true;
        await this.refreshRefusedRevertBackup();
      } else if (this.#hasRefusedRevertBackup) {
        await this.clearRefusedRevertBackup();
      }
    } catch (error) {
      this.#hasRefusedRevertBackup = true;
      const message = `Could not remove the retained Revert recovery copy for ${this.model.identity.path}: ${error instanceof Error ? error.message : String(error)}`;
      this.#port.reportError?.(message);
      throw new RecoveryCleanupPendingError(message);
    }
  }

  /** VS Code took a backup at `destination`; later gestures refresh it until it is deleted. */
  rememberBackup(destination: Uri): void { this.#backup = destination; }
  forgetBackup(destination: Uri): boolean {
    if (this.#backup !== destination) return false;
    this.#backup = null;
    return true;
  }
  backupWasDeleted(): void {
    if (!this.#reassertDirtyAfterBackupDelete) return;
    this.#reassertDirtyAfterBackupDelete = false;
    if (this.model.getSnapshot().dirty) this.#port.markContentChanged?.(this);
  }
  /** Resolves once no refresh is writing, so a deleted backup is not written again afterwards. */
  backupsSettled(): Promise<void> { return this.#backupQueue; }

  /**
   * An accepted keystroke continued the latest edit: VS Code holds that edit already and adds nothing, so it schedules no
   * backup. Rewrite the last backup with the current content, one write at a time, the last write always the latest model.
   */
  didAmend(): void {
    this.#recordRecoveryBackupChange();
    if (this.#backup === null) return;
    if (this.#backupDirty) return;
    this.#backupDirty = true;
    this.#backupQueue = this.#backupQueue.then(async () => {
      this.#backupDirty = false;
      const destination = this.#backup;
      if (destination === null) return;
      try {
        await this.#port.writeBackup(destination, encodeBackup(this.model, this.#workspace.curationPending(this.model.identity.path), this.#recoveryBackupRevision, this.#legacyRefusedRevertBackup, this.#recoveryHistoryId));
      } catch {
        // A failed refresh leaves VS Code's own backup, which is older but whole; the next keystroke tries again.
      }
    });
  }
  /** Ask VS Code's native Revert to run the exact-revision callback supplied by the workspace. */
  async revertThroughWorkbench(run: () => Promise<RevertOutcome>): Promise<RevertOutcome> {
    if (this.#reviewedRevert !== null) throw new Error(`A reviewed Revert is already active for ${this.model.identity.path}.`);
    if (this.#port.runCustomDocumentRevert === undefined) throw new Error(`VS Code cannot safely Revert ${this.model.identity.path} through its native editor.`);
    const request = reviewedRevertRequest(run);
    this.#reviewedRevert = request;
    try {
      await this.#port.runCustomDocumentRevert(this.uri);
      if (!request.callbackStarted) {
        const startTimer = this.#port.startSettleTimer ?? defaultSettleTimer;
        const delivered = await new Promise<boolean>((resolve) => {
          let settled = false;
          let timer: { cancel(): void } | null = null;
          const finish = (started: boolean): void => {
            if (settled) return;
            settled = true;
            timer?.cancel();
            resolve(started);
          };
          timer = startTimer(() => finish(false));
          void request.started.then(() => finish(true));
        });
        if (!delivered) throw new Error(`VS Code did not deliver native Revert for ${this.model.identity.path}; the failed curation buffer remains unchanged.`);
      }
      await request.completed;
      if (request.failure !== null) throw request.failure;
      if (request.result !== null) return request.result;
      throw new Error(`The native Revert callback did not complete for ${this.model.identity.path}; the failed curation buffer remains unchanged.`);
    } finally {
      if (this.#reviewedRevert === request) this.#reviewedRevert = null;
    }
  }

  /** The provider's native Revert callback executes only the workspace's guarded discard operation. */
  async runReviewedRevertFromWorkbench(): Promise<boolean> {
    const request = this.#reviewedRevert;
    if (request === null) return false;
    request.markStarted();
    try {
      const unsettled = await this.settleViews("query");
      if (unsettled !== null) {
        const message = `Could not discard ${this.model.identity.path}: ${unsettled}. Nothing was reverted.`;
        await this.restoreDirtyAfterRefusedNativeRevert(message);
        throw new Error(message);
      }
      const pending = this.#workspace.curationPending(this.model.identity.path);
      const discardSnapshot = pending === null ? null : this.createRefusedRevertBackupSnapshot(pending);
      const result = await this.runInsideDeliveredNativeRevert(request.run);
      request.result = result;
      if (!result.ok) {
        const message = result.reason === "failed" ? result.failure.message : "The curation buffer was not discarded.";
        await this.restoreDirtyAfterRefusedNativeRevert(message);
        throw new Error(message);
      }
      if (discardSnapshot !== null) await this.discardRefusedRevertBackupSnapshot(discardSnapshot);
      await this.clearRefusedRevertBackup();
      const refresh = await this.settleViews("revert");
      if (refresh !== null) throw new Error(`The curation buffer was discarded, but its editor could not be refreshed: ${refresh}.`);
      return true;
    } catch (error) {
      request.failure = error instanceof Error ? error : new Error(String(error));
      throw error;
    } finally {
      request.markCompleted();
    }
  }


  /** VS Code disposes a custom document when its last editor closes; the workbench has already asked about unsaved work. */
  dispose(): void {
    this.#workspace.release(this.model);
    releaseVscodeTilesetCurationPort(this.curationPort);
    this.#onDispose();
  }

  /** Track a webview of this document; the returned function forgets it (its panel was disposed). */
  attachWebview(post: (requestId: string, reason?: SettleReason, saveLock?: number) => PromiseLike<boolean>, notify?: (message: BridgeMessage) => void): () => void {
    const target: SettleTarget = { post, waiting: new Map(), ...(notify === undefined ? {} : { notify }) };
    this.#views.add(target);
    return () => {
      this.#views.delete(target);
      // The view may have accepted edits before it disappeared. Without its answer we cannot claim they reached the
      // model, so a concurrent save/revert/backup must fail rather than proceed on a partial snapshot.
      for (const answer of [...target.waiting.values()]) answer(false);
    };
  }

  /** A webview answered a `settle` request: every edit it had accepted has reached this model. */
  viewSettled(requestId: string, settled = true, message?: string, kind?: SettleFailureKind): void {
    for (const view of this.#views) view.waiting.get(requestId)?.(settled, message, kind);
  }

  /**
   * Ask every live webview of this document to hand over the edits it has accepted but not yet sent (a character edit
   * queued behind an unacknowledged one), and wait until each confirms. A successful answer means its earlier edit
   * messages reached this model. A timed-out, failed or disposed view is not proof of delivery, so save, backup, revert
   * and Save As refuse to proceed. `null` means every live view answered successfully.
   *
   * What this cannot reach: an edit still in transit from a webview that VS Code has not delivered when the workbench
   * asks this document to save, back up or close. VS Code gives no ordering between its own commands and a webview's
   * messages, and a view destroyed before it can be asked is no longer tracked. Those windows remain known gaps in
   * ADR 0022, #2613 and #2652.
   */
  async settleViews(reason: SettleReason, saveLock?: number): Promise<string | null> {
    return (await this.settleViewsOutcome(reason, saveLock)).message;
  }

  /** `settleViews`, saying whether the message is a view's own refusal (text it holds) rather than a failed hand-off. */
  async settleViewsOutcome(reason: SettleReason, saveLock?: number): Promise<{ readonly message: string | null; readonly refused: boolean }> {
    const startTimer = this.#port.startSettleTimer ?? defaultSettleTimer;
    const answers = [...this.#views].map((view) => new Promise<{ readonly message: string | null; readonly refused: boolean }>((resolve) => {
      const requestId = `settle-${++this.#nextSettle}`;
      const timer = startTimer(() => answer(false));
      const answer = (settled: boolean, message?: string, kind?: SettleFailureKind): void => {
        timer.cancel();
        view.waiting.delete(requestId);
        // Only a view reporting text a field holds (`held`) leaves the accepted edits safe to write; a hand-off that was not
        // confirmed (busy after every round, a gone view, a timeout) is a failure whatever sentence it carries (#2613).
        resolve({ message: message ?? (settled ? null : "the editor could not confirm that it handed over its accepted edits"), refused: !settled && kind === "held" });
      };
      view.waiting.set(requestId, answer);
      void view.post(requestId, reason, saveLock).then((delivered) => { if (!delivered) answer(false); }, () => answer(false));
    }));
    const settled = await Promise.all(answers);
    // A failed hand-off outranks a refusal: nothing may be written when the model might miss an accepted edit.
    return settled.find((answer) => answer.message !== null && !answer.refused) ?? settled.find((answer) => answer.message !== null) ?? { message: null, refused: false };
  }

  /**
   * The tile of a source visit not yet shown, for the next view that initializes. It is handed over once, so a later
   * view of the same document (a split) keeps its own tile choice.
   */
  sourceTarget(): number | undefined {
    const tile = this.#sourceTile ?? undefined;
    this.#sourceTile = null;
    return tile;
  }

  /**
   * Select `tile` in every live view of this document, and remember it for a view VS Code creates later. This changes no
   * document state: pixels, drafts and history stay as they were.
   */
  revealSourceTarget(tile: number): void {
    if (!Number.isInteger(tile) || tile < 1) return;
    this.#sourceTile = tile;
    for (const view of this.#views) view.notify?.({ type: "source-target", tile });
  }

  /** The board-editor preferences the webview reads (T-33). */
  boardPreferences(): EditorPreferences {
    const folder = this.#port.folderOf(this.uri);
    return folder === undefined ? DEFAULT_EDITOR_PREFERENCES : this.#port.boardPreferences?.(folder) ?? DEFAULT_EDITOR_PREFERENCES;
  }
  async initialBoardPath(): Promise<string | undefined> {
    const mains = this.#workspace.documents().filter((document) => document.kind === "main");
    const main = mains.length === 1 ? mains[0] : undefined;
    const folder = this.#port.folderOf(this.uri);
    if (main === undefined || folder === undefined) return undefined;
    const reference = asMainDocument(main).getSnapshot().settings.initBoard;
    if (reference === "") return undefined;
    const layout = await projectLayoutOfMain(this.#fs, folder.key, main.identity.path);
    return referencePath(layout, "boards", reference);
  }

  /** Follow a link from this document to the file at `path` in a new editor, remembering where it came from (story 11.4). */
  visit(path: string, reference = false): Promise<VisitOutcome> {
    return this.#navigation.visit(this, path, reference);
  }

  /** Open the artwork source at `path` and select its one-based tile through the host's own document route. */
  visitSource(path: string, tile: number): Promise<VisitOutcome> {
    return this.#navigation.visitSource(this, path, tile);
  }

  /** Go back to where the latest visit started. */
  returnFromVisit(): Promise<ReturnOutcome> {
    return this.#navigation.returnFromVisit(this);
  }

  /**
   * Import this saved board as one new native scene (ADR 0019 native-scene authoring), then open the scene. A live
   * view's accepted edits are handed over and pending work is refused first, so the review always reads the saved board.
   * The board itself is never written, and cancelling the review is not an error.
   */
  async importAsScene(): Promise<PlatformResult<void>> {
    if (this.model.kind !== "board") return platformError("invalid-request", `Only a board can be imported as a scene, and ${this.model.identity.path} is not one.`);
    const folder = this.#port.folderOf(this.uri);
    if (folder === undefined) return platformError("unavailable", `${this.model.identity.path} is outside the open workspace folder, so its project is unavailable.`);
    const result = await importBoardScene({
      fs: this.#fs,
      dialogs: this.#port.dialogs(folder),
      projectId: this.model.identity.projectId,
      boardPath: this.model.identity.path,
      settle: () => this.settleViews("autosave"),
      pendingEdits: () => {
        const state = this.model.getSnapshot();
        return state.dirty || state.saving || state.conflict !== null || this.#port.hasDirtyTextDocument?.(this.uri) === true;
      },
      openScene: async (path) => { await this.#port.openEditor(this.#port.uriFor(folder, path)); },
    });
    return result.ok ? platformOk(undefined) : result;
  }
  async runBoardUpgrade(operation: "stacked-to-rotated" | "tile-to-pixel" | "pre-vector"): Promise<void> {
    if (this.model.kind === "board") await this.#port.runBoardUpgrade?.(this.uri, operation);
  }
  setInitialBoard(path: string, refusal?: () => string | null): Promise<ReturnOutcome> {
    return this.#navigation.setInitialBoard(this, path, refusal);
  }

  /** Let the user choose an asset for a field of this document, through the host's own pick list and dialogs (T-05). */
  pickAsset(request: AssetPickRequest): Promise<PickOutcome> {
    return this.#navigation.pickAsset(this, request);
  }

  /** Project-relative reads for the shared tileset browser; the workspace-bound filesystem cannot cross projects. */
  browserList(path: string) {
    return this.#fs.list(path);
  }

  browserRead(path: string) {
    return this.#fs.read(path);
  }

  /** The picture of a board or a tile bitmap, composed here from the project's files by the one compositor of its kind (AD-29); a webview reads no files. A board's request narrows it to the layers and background shown. */
  async preview(request?: BoardPreviewRequest): Promise<BoardPicture> {
    if (this.model.kind === "tile-bitmap") return previewTileBitmap(this.#fs, this.model.identity.projectId, this.model.serialize(), this.model.identity.path);
    if (this.model.kind !== "board") return { ok: false, message: `A ${this.model.kind} document has no picture.` };
    const preview = await previewBoard(this.#fs, this.model.identity.projectId, this.model.serialize(), { ...request, root: this.#previewRoot });
    return preview.ok ? { ok: true, width: preview.width, height: preview.height, rgba: preview.rgba, warnings: preview.warnings, objectBounds: preview.objectBounds } : preview;
  }
  saveImage(fileName: string, bytes: Uint8Array): Promise<PlatformResult<boolean>> {
    if (this.model.kind !== "board" && this.model.kind !== "tileset") return Promise.resolve(platformError("unavailable", "This document cannot export files."));
    const folder = this.#port.folderOf(this.uri);
    if (folder === undefined || this.#port.saveImage === undefined) return Promise.resolve(platformError("unavailable", "This host cannot save exports."));
    return this.#port.saveImage(folder, fileName, bytes);
  }
  async pickTileImage(): Promise<PlatformResult<OutsideFile | null>> {
    if (this.model.kind !== "tileset") return platformError("invalid-request", "Open a legacy tileset to choose an image for a tile.");
    const folder = this.#port.folderOf(this.uri);
    const dialogs = folder === undefined ? undefined : this.#port.dialogs(folder);
    if (dialogs?.pickFile === undefined) return platformError("unavailable", "This host cannot choose an image from outside the project.");
    try {
      return platformOk(await dialogs.pickFile({ title: "Choose tile image", extensions: [] }));
    } catch (error) {
      return platformError("io-error", error instanceof Error ? error.message : "Could not choose or read the tile image.");
    }
  }
  tileDestinationAvailable(): boolean {
    const folder = this.#port.folderOf(this.uri);
    return this.model.kind === "tileset" && this.model.getSnapshot().readOnly === null
      && folder !== undefined && folder.key === this.model.identity.projectId && this.#port.canWriteProject?.(folder) === true;
  }
  readonly tileDestination: TileDestinationService = async (request) => {
    if (this.model.kind !== "tileset") return platformError("invalid-request", "Open a legacy tileset to save a tile into another tileset.");
    const folder = this.#port.folderOf(this.uri);
    const projectId = this.model.identity.projectId;
    if (folder === undefined || folder.key !== projectId) return platformError("unavailable", "The tileset's project is unavailable.");
    if (!this.tileDestinationAvailable()) return platformError("permission-denied", "This tileset's project is not writable.");
    const layout = await owningProjectLayout(this.#fs, projectId, this.model.identity.path);
    if (this.#destinationAuthority?.projectFolder !== layout.projectFolder) {
      const destinationRefusal = (path: string): string | null => {
        const key = createDocumentIdentity(projectId, path).key;
        const uri = this.#port.uriFor(folder, path);
        return this.#port.isTextDocumentOpen?.(uri) === true || this.#port.isCustomDocumentOpen?.(uri) === true
          || this.#workspace.documents().some((open) => open.identity.key === key)
          ? `Close ${path} before saving a tile into it.` : null;
      };
      this.#destinationAuthority = {
        projectFolder: layout.projectFolder,
        service: createTileDestinationService({
          source: this.model as unknown as TilesetArtDocument,
          layout,
          isCurrent: () => this.tileDestinationAvailable() && this.#workspace.documents().includes(this.model),
          destinationRefusal,
          checkpoint: {
            fs: this.#fs, projectId,
            hash: async (bytes) => [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
            newId: () => globalThis.crypto.randomUUID(), time: () => new Date().toISOString(),
            guard: async (path) => destinationRefusal(path),
            consent: async () => false, // The shared inspector confirms the exact file and slot, without a second prompt.
          },
        }),
      };
    }
    return this.#destinationAuthority.service(request);
  };
  readonly growSheet: TilesetSheetGrowthAction = async (bitmapPath, width, height) => {
    const { projectId, path: tilesetPath } = this.model.identity;
    const layout = await owningProjectLayout(this.#fs, projectId, tilesetPath);
    if (!this.tileDestinationAvailable() || !this.#workspace.documents().includes(this.model)) {
      return platformError("unavailable", "This tileset is not open in a writable project.");
    }
    return growTilesetSheet({
      fs: this.#fs, projectId, layout, checkpoints: this.#workspace.checkpoints,
      request: { tilesetPath, bitmapPath, width, height },
    });
  };
  readonly saveSheetBrush: TilesetSheetBrushAction = async (bitmapPath, fileName, selection, references) => {
    const { projectId, path: tilesetPath } = this.model.identity;
    const layout = await owningProjectLayout(this.#fs, projectId, tilesetPath);
    if (!this.tileDestinationAvailable() || !this.#workspace.documents().includes(this.model)) {
      return platformError("unavailable", "This tileset is not open in a writable project.");
    }
    return saveTilesetSheetBrush({
      fs: this.#fs, projectId, layout, checkpoints: this.#workspace.checkpoints,
      tilesetPath, bitmapPath, fileName, selection, references,
    });
  };
  /** Read a project-relative preview asset through this document's project-bound host filesystem. */
  readProject(path: string): Promise<PlatformResult<Uint8Array>> {
    return this.#fs.readProject(this.model.identity.projectId, path);
  }
  async animationAction(action: "commit" | "list" | "retry" | "restore" | "delete" | "ignore", id?: string, command?: AnimationCommand, bitmaps?: readonly AnimationBitmap[]): Promise<PlatformResult<CheckpointGroup | readonly CheckpointEntry[] | void>> {
    if (this.model.kind !== "animation") return platformError("invalid-request", "Open an animation to use this wizard.");
    const folder = this.#port.folderOf(this.uri);
    if (folder === undefined) return platformError("unavailable", "The animation's project is unavailable.");
    const env: CheckpointEnvironment = {
      fs: this.#fs, projectId: this.model.identity.projectId,
      hash: async (bytes) => [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes.slice().buffer))].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
      newId: () => globalThis.crypto.randomUUID(), time: () => new Date().toISOString(),
      guard: async (path, removing) => {
        if (this.#port.isTextDocumentOpen?.(this.#port.uriFor(folder, path)) === true) return `Save or resolve your work and close ${path} in its native text editor before replacing or removing it.`;
        const key = createDocumentIdentity(this.model.identity.projectId, path).key;
        const open = this.#workspace.documents().find((doc) => doc.identity.key === key);
        if (open === undefined) return null;
        const state = open.getSnapshot();
        return open === this.model && !removing && !state.dirty && !state.saving && state.conflict === null ? null : `Save or resolve your work and close ${path} before replacing or removing it.`;
      },
      consent: async (paths) => await this.#port.dialogs(folder).ask({ message: "Replace these files?", detail: `${paths.join(", ")}. Original contents remain in project recovery history.`, choices: [{ id: "replace", label: "Replace" }, { id: "cancel", label: "Cancel" }], cancel: "cancel" }) === "replace",
      revalidateCreation: async (policy, targets) => {
        if (policy !== "native-region-brush") return null;
        return await revalidateVscodeNativeRegionBrushCreation({
          fs: this.#fs,
          projectId: this.model.identity.projectId,
          targets,
          checkInputState: createWorkspaceSceneInputCheck(this.#workspace, null),
          isCurrent: () => this.#port.folderOf(this.uri)?.key === folder.key,
        });
      },
    };
    const authoring = createAnimationAuthoring(env, asAnimationDocument(this.model), async () => {
      const saved = await this.saveThroughWorkbench();
      return saved.ok ? platformOk(undefined) : platformError("io-error", saved.failure.message);
    }, (editId) => this.didEdit(editId));
    if (action === "list") return authoring.list();
    if (action === "ignore") return authoring.ignoreHistory();
    if (action === "commit") return command === undefined ? platformError("invalid-request", "Missing animation edit.") : authoring.commitAnimation(command, bitmaps ?? []);
    if (id === undefined) return platformError("invalid-request", "Missing recovery group.");
    return action === "delete" ? authoring.deleteGroup(id) : authoring[action](id);
  }

  /**
   * Save through the model; the provider's `saveCustomDocument` is the only caller.
   *
   * The browser host and VS Code complete a save differently. The browser workspace marks clean only the revision it
   * wrote, so an edit made during the write stays dirty (ADR 0022 D3.3). VS Code moves its save point to the latest edit
   * it has heard of when `saveCustomDocument` resolves, and its close dialog closes the tab unless the working copy is
   * still dirty right after that. Resolving after writing only an earlier revision would therefore show the later edit as
   * saved and let close drop it. So an edit that reached this model during the write is written by another round before
   * the save resolves; after `SAVE_ROUNDS` writes that each found newer work, the save fails visibly and the edits stay
   * dirty in the model and in VS Code (#2200, #2220). An edit or undo the workbench applies after this resolves but
   * before it records the save is outside the provider's reach (ADR 0022 D14.6, #2225).
   */
  async save(): Promise<SaveResult> {
    return this.withSaveLock(async (saveLock) => {
      let result = await this.#save(saveLock);
      if (result.ok) {
        const savedRevision = this.model.editRevision;
        await this.clearRefusedRevertBackup();
        if (this.model.editRevision !== savedRevision) {
          const path = this.model.identity.path;
          result = { ok: false, failure: { document: path, kind: "write", code: null, message: `Could not save ${path}: it changed while retiring its Revert recovery copy. The newer edits remain unsaved; save again.` } };
        }
      }
      this.#saves += 1;
      this.#lastSave = result;
      return result;
    });
  }

  #nextSaveLock = 0;
  readonly #saveLocks = new Set<number>();

  /** A late-opening split inherits the active locks before its form becomes editable. */
  activeSaveLocks(): readonly number[] {
    return [...this.#saveLocks];
  }

  /** Keep the views locked until this particular write finishes, even if saves overlap. */
  async withSaveLock<T>(operation: (saveLock: number) => Promise<T>): Promise<T> {
    const saveLock = ++this.#nextSaveLock;
    this.#saveLocks.add(saveLock);
    try {
      return await operation(saveLock);
    } finally {
      this.#saveLocks.delete(saveLock);
      for (const view of this.#views) view.notify?.({ type: "unlock", saveLock });
    }
  }

  async #save(saveLock: number): Promise<SaveResult> {
    const unsettled = await this.settleViews(this.#settleReason(), saveLock);
    if (unsettled !== null) {
      const path = this.model.identity.path;
      const failed: SaveResult = { ok: false, failure: { document: path, kind: "write", code: null, message: `Could not save ${path}: ${unsettled.replace(/\.+$/, "")}. Nothing was written and the edits it holds stay unsaved; save again.` } };
      return failed;
    }
    const reviewed = this.#reviewedSave;
    let result: SaveResult;
    if (reviewed !== null) {
      this.#reviewedSave = null;
      // One receiving write is authorized: a later ordinary edit must not be saved in a second workbench round.
      result = await reviewed();
    } else {
      const reason = this.#saveReason();
      result = await this.model.save(reason, { groupId: this.#restoreGroupId });
      for (let round = 1; result.ok && this.model.getSnapshot().dirty && round < SAVE_ROUNDS; round += 1) {
        result = await this.model.save(reason, { groupId: this.#restoreGroupId });
      }
    }
    if (result.ok && this.model.getSnapshot().dirty) {
      const path = this.model.identity.path;
      result = {
        ok: false,
        failure: { document: path, kind: "write", code: null, message: reviewed === null
          ? `Could not save ${path}: it was edited during each of ${SAVE_ROUNDS} writes. The latest edits are kept unsaved; save again.`
          : `${path} was edited during curation Save. The reviewed bytes were written; the newer edits are kept unsaved.` },
      };
    }
    return result;
  }

  /**
   * A Save from the view goes through VS Code's own save, so its working copy is marked clean only by
   * `saveCustomDocument` (#2092). The result is that call's, so an edit made during the write is written by the same
   * save (see `save`), and a workbench that never called it is reported as not saving.
   */
  async saveThroughWorkbench(groupId: string | null = null, reviewed: (() => Promise<SaveResult>) | null = null): Promise<SaveResult> {
    const path = this.model.identity.path;
    const before = this.#saves;
    const previousRestoreGroupId = this.#restoreGroupId;
    let accepted = false;
    try {
      this.#restoreGroupId = groupId;
      this.#explicitSaves += 1;
      if (reviewed !== null) {
        this.#reviewedSave = reviewed;
      }
      accepted = (await this.#port.saveEditor(this.uri)) !== undefined;
    } catch (error) {
      // The provider's own failure when it ran (a refused write, or edits that kept outrunning it); otherwise VS Code's.
      if (this.#saves !== before && !this.#lastSave.ok) return this.#lastSave;
      const saveError = this.model.getSnapshot().saveError;
      return { ok: false, failure: saveError ?? {
        document: path,
        kind: "write",
        code: null,
        message: `Could not save ${path}: ${error instanceof Error ? error.message : String(error)}`,
      } };
    } finally {
      this.#explicitSaves -= 1;
      if (this.#reviewedSave === reviewed) this.#reviewedSave = null;
      this.#restoreGroupId = previousRestoreGroupId;
    }
    if (!accepted && this.#saves !== before && !this.#lastSave.ok) return this.#lastSave;
    if (!accepted || this.#saves === before) {
      return { ok: false, failure: { document: path, kind: "write", code: null, message: `Could not save ${path}: VS Code did not save this custom document.` } };
    }
    return this.#lastSave;
  }

  /**
   * Settle a change made on disk (ADR 0022 D14.2). Revert File only targets the active editor and cannot safely
   * reload this document after a focus change. Reject even a forged reload request and keep both versions intact.
   */
  async resolveConflict(choice: ConflictChoice): Promise<ConflictResult> {
    if (choice === "reload") {
      return {
        ok: false,
        reason: "cannot-reload",
        message: `Cannot safely reload ${this.model.identity.path}: VS Code's Revert File command only targets the active editor, which may change before command dispatch. Your changes and conflict were kept.`,
      };
    }
    return resolveRecoveryConflict(this.model, choice);
  }
}

/** One webview of a document, and the `settle` requests it has not yet answered. */
interface SettleTarget {
  post(requestId: string, reason?: SettleReason, saveLock?: number): PromiseLike<boolean>;
  /** A message sent outside a request/answer pair, such as a source visit's tile. */
  notify?(message: BridgeMessage): void;
  /** A hand-off answer: `settled` is false when the view could not confirm its accepted edits; the message is a reason it refuses. */
  readonly waiting: Map<string, (settled: boolean, message?: string, kind?: SettleFailureKind) => void>;
}

/** What a document can ask of the provider for navigation: the project-wide parts of story 11.4. */
interface DocumentNavigation<Uri extends UriLike> {
  visit(origin: GameDocument<Uri>, path: string, reference: boolean): Promise<VisitOutcome>;
  /** Open `path` and select its one-based tile in the editor the registry gives it; the origin is unchanged. */
  visitSource(origin: GameDocument<Uri>, path: string, tile: number): Promise<VisitOutcome>;
  returnFromVisit(origin: GameDocument<Uri>): Promise<ReturnOutcome>;
  setInitialBoard(origin: GameDocument<Uri>, path: string, refusal?: () => string | null): Promise<ReturnOutcome>;
  pickAsset(origin: GameDocument<Uri>, request: AssetPickRequest): Promise<PickOutcome>;
}

export interface GameEditorProvider<Uri extends UriLike> {
  openCustomDocument(uri: Uri, backupId: string | undefined): Promise<GameDocument<Uri>>;
  saveCustomDocument(document: GameDocument<Uri>): Promise<void>;
  saveCustomDocumentAs(document: GameDocument<Uri>, destination: Uri): Promise<void>;
  revertCustomDocument(document: GameDocument<Uri>): Promise<void>;
  backupCustomDocument(document: GameDocument<Uri>, destination: Uri): Promise<{ readonly id: string; delete(): Promise<void> }>;
  /** Connect a webview panel (a new one, or one VS Code re-created after hiding it) to the document's model. */
  resolveCustomEditor(document: GameDocument<Uri>, webview: WebviewPort): void;
  /** The live document the workbench has open for `uri`, when it has one; a host command outside an editor uses its settled state. */
  openDocument(uri: Uri): GameDocument<Uri> | undefined;
  /** The project workspace and files of a folder, for a host view outside a custom editor (the History command, #2833). */
  returnFromLinkedVisit(uri: Uri): Promise<ReturnOutcome>;
  /** The project workspace and files of a folder, for a host view outside a custom editor. */
  browserSessionFor(folder: WorkspaceFolderLike<Uri>, mainPath: string): BrowserSession;
  workspaceFor(folder: WorkspaceFolderLike<Uri>): { readonly fs: FileSystemService; readonly workspace: DocumentWorkspace };
}

/** Make the provider. `fire` is `onDidChangeCustomDocument`'s emitter. */
export function createGameEditorProvider<Uri extends UriLike>(port: GameEditorPort<Uri>, fire: (event: GameEditEvent<Uri>) => void): GameEditorProvider<Uri> {
  const fontOperations = new WeakMap<GameDocument<Uri>, Promise<void>>();
  const workspaces = new Map<string, { readonly fs: FileSystemService; readonly workspace: DocumentWorkspace; readonly visits: Visits; readonly browserSessions: Map<string, BrowserSession> }>();
  const hostDocuments = new WeakMap<AnyDocument, GameDocument<Uri>>();
  /** The live document of each open identity, so a host command outside an editor reaches its settled state. */
  const openDocuments = new Map<string, GameDocument<Uri>>();
  /** A source visit's one-based tile by document identity, until the editor VS Code is opening has been created. */
  const pendingSourceTiles = new Map<string, number>();
  const createWorkspace = (folder: WorkspaceFolderLike<Uri>, fs: FileSystemService): DocumentWorkspace => {
    const policy = port.historyPolicy;
    const ownership = createSceneBuildOwnershipReader(fs);
    let workspace: DocumentWorkspace | undefined;
    const created = createDocumentWorkspace({
      projectId: folder.key,
      services: { fs, dialogs: port.dialogs(folder), capabilities: new Set(port.capabilities) },
      ...(policy === undefined ? {} : { historyPolicy: () => policy.call(port, folder) }),
      isExternalCustomEditorOpen: (path) => port.isCustomDocumentOpen?.(port.uriFor(folder, path)) === true,
      discardCurationPending: async (model, revertReviewed) => {
        const document = hostDocuments.get(model);
        if (document === undefined || document.nativeRevertCallbackDelivered) return await revertReviewed();
        return await document.revertThroughWorkbench(revertReviewed);
      },
      validateCurationOpenDocument: (model) => hostDocuments.get(model)?.curationHistoryRefusal() ?? null,
      externalHistory: {
        current: async (path) => await port.nativeTextDocument?.(port.uriFor(folder, path)) ?? null,
        apply: async (path, bytes, expected, groupId) => await port.restoreNativeTextDocument?.(port.uriFor(folder, path), bytes, expected, groupId) ?? null,
      },
      revalidateCheckpointCreation: async (creationPolicy, targets) => {
        if (creationPolicy !== "native-region-brush") return null;
        if (workspace === undefined) throw new Error("The project workspace is not ready to revalidate native brush recovery.");
        return await revalidateVscodeNativeRegionBrushCreation({
          fs,
          projectId: folder.key,
          ownership,
          targets,
          checkInputState: createWorkspaceSceneInputCheck(workspace, null),
          isCurrent: () => workspaces.get(folder.key)?.workspace === workspace,
        });
      },
      settleOpenDocument: async (model) => {
        const document = hostDocuments.get(model);
        return document === undefined || await document.settleViews("autosave") === null;
      },
      markCurationAccepted: (model) => hostDocuments.get(model)?.didAcceptCuration(),
      restoreOpenDocument: async (model, editId, groupId, saveReviewed) => {
        const document = hostDocuments.get(model);
        if (document === undefined) return saveReviewed === null ? model.save("manual", { groupId }) : saveReviewed();
        if (saveReviewed === null) document.didEdit(editId);
        return document.saveThroughWorkbench(groupId, saveReviewed);
      },
      onCurationReceipt: async (model) => {
        const document = hostDocuments.get(model);
        if (document !== undefined) await document.clearRefusedRevertBackup();
      },
    });
    workspace = created;
    return created;
  };
  type Project = { readonly fs: FileSystemService; readonly workspace: DocumentWorkspace; readonly visits: Visits; readonly browserSessions: Map<string, BrowserSession>; readonly path: string };
  const projectIn = (folder: WorkspaceFolderLike<Uri>, uri: Uri): Project => {
    let project = workspaces.get(folder.key);
    if (project === undefined) {
      const fs = port.fileSystem(folder);
      const workspace = createWorkspace(folder, fs);
      project = { fs, workspace, visits: createVisits(workspace), browserSessions: new Map() };
      workspaces.set(folder.key, project);
    }
    return { ...project, path: uri.path.slice(folder.uri.path.replace(/\/$/, "").length + 1) };
  };
  const browserSessionFor = (project: Pick<Project, "browserSessions">, folder: WorkspaceFolderLike<Uri>, owner: string | null): BrowserSession => {
    const key = owner === null ? `workspace:${folder.key}` : createDocumentIdentity(folder.key, owner).key;
    let session = project.browserSessions.get(key);
    if (session === undefined) {
      session = createBrowserSession();
      project.browserSessions.set(key, session);
    }
    return session;
  };
  const nameOf = (uri: Uri): string => uri.path.split("/").at(-1) ?? uri.path;
  const folderOfDocument = (document: GameDocument<Uri>): WorkspaceFolderLike<Uri> => {
    const folder = port.folderOf(document.uri);
    if (folder === undefined) throw new Error(`${document.model.identity.path} is outside the open workspace`);
    return folder;
  };

  const workspaceFor = (folder: WorkspaceFolderLike<Uri>): { readonly fs: FileSystemService; readonly workspace: DocumentWorkspace } => {
    const existing = workspaces.get(folder.key);
    if (existing !== undefined) return existing;
    const fs = port.fileSystem(folder);
    const workspace = createWorkspace(folder, fs);
    const project = { fs, workspace, visits: createVisits(workspace), browserSessions: new Map<string, BrowserSession>() };
    workspaces.set(folder.key, project);
    return project;
  };

  /**
   * Open `path` in the editor the registry gives it, recording the visit, and hand a source visit's one-based tile to that
   * document: the live one at once, a new one when the provider creates it. VS Code can activate an editor it resolved
   * earlier without asking for the document again, so the tile is also delivered after `openEditor` settles.
   */
  const openVisited = async (origin: GameDocument<Uri>, project: Project, folder: WorkspaceFolderLike<Uri>, path: string, tile: number | null): Promise<VisitOutcome> => {
    const key = createDocumentIdentity(folder.key, path).key;
    project.visits.begin(origin.model.identity.path, path);
    const liveFor = (): GameDocument<Uri> | undefined => {
      const opened = project.workspace.documents().find((document) => document.identity.key === key);
      return opened === undefined ? undefined : hostDocuments.get(opened);
    };
    if (tile !== null) {
      const live = liveFor();
      if (live === undefined) pendingSourceTiles.set(key, tile);
      else live.revealSourceTarget(tile);
    }
    try {
      await port.openEditor(port.uriFor(folder, path));
    } catch (error) {
      // The editor did not open: forget the visit, so a later return does not go back from a place never reached.
      project.visits.end();
      pendingSourceTiles.delete(key);
      return { ok: false, message: `${path} could not be opened: ${error instanceof Error ? error.message : String(error)}` };
    }
    // Whatever happened, the tile is for this visit only; a later ordinary open must not inherit it.
    const pending = pendingSourceTiles.get(key);
    pendingSourceTiles.delete(key);
    if (tile === null) return { ok: true, path };
    const live = liveFor();
    if (live === undefined) return { ok: false, message: `${path} opened in an editor that cannot select tile ${tile}. Reopen it with the tileset artwork editor.` };
    if (pending !== undefined) live.revealSourceTarget(pending);
    return { ok: true, path };
  };

  const navigation: DocumentNavigation<Uri> = {
    async visit(origin, path, reference) {
      const folder = folderOfDocument(origin);
      const project = projectIn(folder, origin.uri);
      const kind = kindForPath(path);
      if (kind === null) {
        const nativeAsset = isNativeVisitPath(path);
        if (!reference && nativeAsset) {
          const resolved = await resolveDocumentPath(project.fs, path);
          if (!resolved.ok) return { ok: false, message: resolved.kind === "case-conflict" ? resolved.message : `Could not check ${path}: ${resolved.error.message}` };
          if (!resolved.exists) return { ok: false, message: `${path} is not in the project, so there is nothing to visit.` };
          const separator = resolved.path.lastIndexOf("/");
          const parent = separator < 0 ? "" : resolved.path.slice(0, separator);
          const name = separator < 0 ? resolved.path : resolved.path.slice(separator + 1);
          const listing = await project.fs.list(parent);
          if (!listing.ok) return { ok: false, message: `Could not check ${resolved.path}: ${listing.error.message}` };
          if (!listing.value.some((entry) => entry.name === name && entry.kind === "file")) {
            return { ok: false, message: `${resolved.path} is not a file, so there is nothing to visit.` };
          }
          return openVisited(origin, project, folder, resolved.path, null);
        }
        return { ok: false, message: `${path} has no registered editor, so there is nothing to visit.` };
      }
      let target = path;
      if (reference) {
        if (kind.id !== "board" && kind.id !== "program" && kind.id !== "item" && kind.id !== "character" && kind.id !== "tile-bitmap") {
          return { ok: false, message: "This value is inline code or has no linked asset editor. Its text has not been changed." };
        }
        const assetKind = kind.id === "board" ? "boards" : kind.id === "program" ? "programs" : kind.id === "item" ? "items" : kind.id === "character" ? "characters" : "bitmaps";
        const openMain = project.workspace.documents().filter((document) => document.kind === "main");
        const mainPaths = openMain.map((document) => document.identity.path);
        if (mainPaths.length === 0) {
          const search = [""];
          const seen = new Set<string>();
          while (search.length > 0) {
            const directory = search.pop()!;
            if (seen.has(directory)) continue;
            seen.add(directory);
            const listing = await project.fs.list(directory);
            if (!listing.ok) return { ok: false, message: `Could not find the owning game file: ${listing.error.message}` };
            for (const entry of listing.value) {
              const candidate = directory === "" ? entry.name : `${directory}/${entry.name}`;
              if (entry.kind === "directory") search.push(candidate);
              else if (entry.kind === "file" && candidate.toLowerCase().endsWith(".gam")) mainPaths.push(candidate);
            }
          }
        }
        if (mainPaths.length === 0) return { ok: false, message: "This project has no main game file, so the link cannot be resolved." };
        const mainPath = mainPaths.length === 1 ? mainPaths[0] : await port.quickPick(mainPaths.map((candidate) => ({ id: candidate, label: candidate })), "Choose the owning main game file");
        if (mainPath === undefined) return { ok: false, message: "Linked-file navigation cancelled." };
        const layout = await projectLayoutOfMain(project.fs, folder.key, mainPath);
        target = referencePath(layout, assetKind, path);
      }
      const resolved = await resolveDocumentPath(project.fs, target);
      if (!resolved.ok) return { ok: false, message: resolved.kind === "case-conflict" ? resolved.message : `Could not check ${path}: ${resolved.error.message}` };
      if (!resolved.exists) return { ok: false, message: `${path} is not in the project, so there is nothing to visit.` };
      return openVisited(origin, project, folder, resolved.path, null);
    },
    async visitSource(origin, path, tile) {
      const folder = folderOfDocument(origin);
      const project = projectIn(folder, origin.uri);
      if (kindForPath(path) === null) return { ok: false, message: `${path} has no registered editor, so there is nothing to open.` };
      const resolved = await resolveDocumentPath(project.fs, path);
      if (!resolved.ok) return { ok: false, message: resolved.kind === "case-conflict" ? resolved.message : `Could not check ${path}: ${resolved.error.message}` };
      if (!resolved.exists) return { ok: false, message: `${path} is not in the project, so there is nothing to open.` };
      return openVisited(origin, project, folder, resolved.path, tile);
    },
    async returnFromVisit(origin) {
      const folder = folderOfDocument(origin);
      const project = projectIn(folder, origin.uri);
      const entry = project.visits.end();
      if (entry === null) return { ok: false, message: "There is no visit to return from." };
      const wasOpen = project.workspace.documents().some((document) => document.identity.path === entry.originPath);
      try {
        await port.openEditor(port.uriFor(folder, entry.originPath));
      } catch (error) {
        return { ok: false, message: `${entry.originPath} could not be opened again (${error instanceof Error ? error.message : String(error)}). Nothing was changed.` };
      }
      return {
        ok: true,
        path: entry.originPath,
        message: wasOpen ? null : `${entry.originPath} had been closed, so it was opened again from its file. Edits that were not saved before it closed are not in it.`,
      };
    },
    async setInitialBoard(origin, boardPath, refusal) {
      const folder = folderOfDocument(origin);
      const project = projectIn(folder, origin.uri);
      const openMain = project.workspace.documents().filter((document) => document.kind === "main");
      const mainPaths: string[] = [];
      if (openMain.length === 0) {
        const search = [""];
        const seen = new Set<string>();
        while (search.length > 0) {
          const directory = search.pop()!;
          if (seen.has(directory)) continue;
          seen.add(directory);
          const listing = await project.fs.list(directory);
          if (!listing.ok) return { ok: false, message: `Could not find the owning game file: ${listing.error.message}` };
          for (const entry of listing.value) {
            const path = directory === "" ? entry.name : `${directory}/${entry.name}`;
            if (entry.kind === "directory") search.push(path);
            else if (entry.kind === "file" && path.toLowerCase().endsWith(".gam")) mainPaths.push(path);
          }
        }
      }
      const choices = openMain.length > 0 ? openMain.map((document) => document.identity.path) : mainPaths;
      if (choices.length === 0) return { ok: false, message: "This project has no main game file, so the initial board cannot be changed." };
      const selected = choices.length === 1 ? choices[0] : await port.quickPick(choices.map((path) => ({ id: path, label: path })), "Choose the owning main game file");
      if (selected === undefined) return { ok: false, message: "Initial-board change cancelled; no file was changed." };
      const layout = await projectLayoutOfMain(project.fs, folder.key, selected);
      const boardLink = linkFor(layout, "boards", boardPath);
      if (!boardLink.inside) return { ok: false, message: `${boardPath} is not inside this game's Boards folder, so it cannot be set as the initial board.` };
      const beforeOpen = refusal?.();
      if (beforeOpen != null) return { ok: false, message: beforeOpen };
      try {
        await port.openEditor(port.uriFor(folder, selected));
      } catch (error) {
        return { ok: false, message: `${selected} could not be opened: ${error instanceof Error ? error.message : String(error)}` };
      }
      const opened = await project.workspace.open(selected);
      if (!opened.ok) return { ok: false, message: `${selected}: ${opened.error.kind === "read" || opened.error.kind === "format" ? opened.error.error.message : opened.error.message}` };
      if (opened.document.kind !== "main") return { ok: false, message: `${selected} is not a supported main game file.` };
      const owner = hostDocuments.get(opened.document);
      if (owner === undefined) return { ok: false, message: `${selected} is not open in its game editor, so its undo history cannot be updated safely.` };
      const beforeWrite = refusal?.();
      if (beforeWrite != null) return { ok: false, message: beforeWrite };
      const result = await opened.document.apply({ type: "apply-settings", changes: { initBoard: boardLink.reference } });
      if (!result.ok) return { ok: false, message: result.rejection.message };
      owner.didEdit(result.editId);
      return { ok: true, path: selected, message: `Changed ${selected}'s initial board. Save the main game file separately.` };
    },
    async pickAsset(origin, request) {
      const folder = folderOfDocument(origin);
      const project = projectIn(folder, origin.uri);
      const picker = createAssetPicker({
        services: { fs: project.fs, dialogs: port.dialogs(folder), capabilities: new Set(port.capabilities) },
        layout: await owningProjectLayout(project.fs, folder.key, origin.model.identity.path, origin.model.kind === "main" ? origin.model.identity.path : undefined),
        kind: request.kind,
        extensions: request.extensions,
        ...(request.content === undefined ? {} : { content: request.content }),
        field: request.field,
      });
      await picker.refresh();
      // The host's own pick list stands in for the picker view: the model decides, the list only shows and asks.
      for (;;) {
        const snapshot = picker.getSnapshot();
        const items = [
          ...snapshot.candidates.map((candidate) => ({ id: `file:${candidate.reference}`, label: candidate.reference })),
          { id: "outside", label: "Choose a file from outside the project…", ...(snapshot.outsideUnavailable === null ? {} : { description: "not available on this host" }) },
        ];
        const choice = await port.quickPick(items, snapshot.message ?? `Choose ${request.field} (files in ${snapshot.folder}, including its folders)`);
        if (choice === undefined) return picker.cancel();
        if (choice === "outside") {
          const outcome = await picker.pickOutside();
          if (outcome.chosen) return outcome;
          continue;
        }
        picker.select(choice.slice("file:".length));
        const outcome = await picker.confirm();
        if (outcome.chosen) return outcome;
      }
    },
  };

  const curationPortFor = async (folder: WorkspaceFolderLike<Uri>, fs: FileSystemService, workspace: DocumentWorkspace, path: string): Promise<TilesetCurationPort | undefined> => {
    if (port.createCurationPort === undefined) return undefined;
    const owner = await resolveVscodeCurationOwner(fs, folder.key, path);
    if (owner === null || owner.mainPath === null) return undefined;
    return port.createCurationPort({
      fs,
      projectId: folder.key,
      workspace,
      owner: { mainPath: owner.mainPath, projectFolder: owner.layout.projectFolder },
      resolveOwner: (path) => resolveVscodeCurationOwner(fs, folder.key, path),
      isCurrent: () => port.folderOf(folder.uri)?.key === folder.key,
      externalDocuments: () => port.curationExternalDocuments?.(folder) ?? [],
    });
  };
  return {
    async openCustomDocument(uri, backupId) {
      const folder = port.folderOf(uri);
      if (folder === undefined) throw new Error(`${nameOf(uri)} is outside the open workspace`);
      const project = projectIn(folder, uri);
      const { workspace, fs, path } = project;
      const retireFallbackCopy = async (
        entry: { readonly bytes: Uint8Array; readonly legacy: boolean },
        historyId: string | null,
      ): Promise<void> => {
        if (entry.legacy) {
          await port.deleteLegacyRefusedRevertBackup?.(uri, entry.bytes);
        } else {
          await port.deleteRefusedRevertBackup?.(uri, folder.key, historyId, entry.bytes);
        }
      };
      let refusedFallbacks: { readonly bytes: Uint8Array; readonly legacy: boolean }[] = [];
      try {
        if (port.readRefusedRevertBackups !== undefined) {
          refusedFallbacks = [...await port.readRefusedRevertBackups(uri, folder.key)];
        } else {
          const fallback = await port.readRefusedRevertBackup?.(uri, folder.key);
          if (fallback !== undefined) refusedFallbacks = [fallback];
        }
      } catch (error) {
        if (error instanceof RecoveryCleanupPendingError) throw error;
        const message = `The retained Revert recovery copy for ${path} could not be read: ${error instanceof Error ? error.message : String(error)}.`;
        if (backupId === undefined) throw new Error(`${message} The disk version was not opened to avoid discarding retained work.`);
        port.reportError?.(`${message} The workbench backup will be used, but retained changes may be missing.`);
      }
      let refusedFallback = refusedFallbacks[0];
      let fallbackDecoded: ReturnType<typeof decodeBackup> | null = null;
      let fallbackDecodeError: unknown = null;
      if (refusedFallback !== undefined) {
        try { fallbackDecoded = decodeBackup(refusedFallback.bytes); }
        catch (error) { fallbackDecodeError = error; }
      }
      if (backupId !== undefined || refusedFallbacks.length > 0) {
        const resolved = await resolveDocumentPath(fs, path);
        if (!resolved.ok) throw new Error(resolved.kind === "case-conflict" ? resolved.message : `${nameOf(uri)}: ${resolved.error.message}`);
        const identity = createDocumentIdentity(folder.key, resolved.path);
        const kind = kindForPath(resolved.path);
        if (kind === null) throw new Error(`${nameOf(uri)} is not a file type the editor opens.`);
        let fallbackOwnerMatches = fallbackDecoded?.owner === null
          || (fallbackDecoded?.owner?.projectId === folder.key && fallbackDecoded.owner.path === resolved.path);
        let fallbackHasOtherOwner = fallbackDecoded !== null && (
          (fallbackDecoded.pending !== null && fallbackDecoded.pending.path !== resolved.path)
          || (fallbackDecoded.owner !== null && !fallbackOwnerMatches)
        );
        let fallbackMatchesPath = fallbackDecoded !== null && fallbackDecoded.pending !== null
          && fallbackDecoded.pending.path === resolved.path && fallbackOwnerMatches;
        let workbenchBackup: Uint8Array | undefined;
        let workbenchDecoded: ReturnType<typeof decodeBackup> | null = null;
        let workbenchError: unknown = null;
        let workbenchBackupRetired = false;
        if (backupId !== undefined) {
          try {
            workbenchBackup = await port.readBackup(backupId);
            workbenchDecoded = decodeBackup(workbenchBackup);
            if (port.isRefusedRevertSnapshotDiscarded !== undefined
              && await port.isRefusedRevertSnapshotDiscarded(uri, folder.key, workbenchBackup)) {
              workbenchBackupRetired = true;
              workbenchBackup = undefined;
              workbenchDecoded = null;
            }
          } catch (error) {
            workbenchError = error;
            workbenchBackup = undefined;
            workbenchDecoded = null;
          }
        }
        const matchingFallbacks: { readonly index: number; readonly entry: { readonly bytes: Uint8Array; readonly legacy: boolean }; readonly decoded: ReturnType<typeof decodeBackup> }[] = [];
        for (let index = 0; index < refusedFallbacks.length; index += 1) {
          const entry = refusedFallbacks[index]!;
          try {
            const decoded = decodeBackup(entry.bytes);
            const ownerMatches = decoded.owner === null
              || (decoded.owner.projectId === folder.key && decoded.owner.path === resolved.path);
            if (decoded.pending !== null && decoded.pending.path === resolved.path && ownerMatches) {
              matchingFallbacks.push({ index, entry, decoded });
            }
          } catch (error) {
            port.reportError?.(`A retained Revert recovery copy for ${resolved.path} is invalid: ${error instanceof Error ? error.message : String(error)}.`);
          }
        }
        let distinctFallbacks: typeof matchingFallbacks = [];
        for (const candidate of matchingFallbacks) {
          if (!distinctFallbacks.some((existing) => sameRecoverySnapshot(existing.decoded, candidate.decoded))) {
            distinctFallbacks.push(candidate);
          }
        }
        if (distinctFallbacks.length > 1) {
          const first = distinctFallbacks[0]!.decoded;
          const sameLineage = first.owner !== null && first.historyId !== null && first.modelRevision !== null
            && distinctFallbacks.every(({ decoded }) => decoded.owner?.projectId === first.owner!.projectId
              && decoded.owner.path === first.owner!.path
              && decoded.historyId === first.historyId
              && decoded.modelRevision !== null);
          if (sameLineage) {
            const newestRevision = Math.max(...distinctFallbacks.map(({ decoded }) => decoded.modelRevision!));
            const newest = distinctFallbacks.filter(({ decoded }) => decoded.modelRevision === newestRevision);
            if (newest.length === 1) distinctFallbacks = newest;
          }
        }
        if (distinctFallbacks.length > 0) {
          let selectedFallback = distinctFallbacks[0]!;
          if (distinctFallbacks.length > 1) {
            const choices = distinctFallbacks.map((candidate, index) => ({
              id: `journal-${index}`,
              label: `Recover curation copy ${candidate.decoded.historyId?.slice(0, 8) ?? index + 1}`,
              description: `${candidate.decoded.bytes.byteLength} bytes`,
            }));
            const choice = await port.quickPick([...choices, { id: "cancel", label: "Cancel and keep every recovery copy" }], `Several independently saved curation branches exist for ${resolved.path}.`);
            const selectedIndex = typeof choice === "string" && choice.startsWith("journal-") ? Number(choice.slice("journal-".length)) : -1;
            if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= distinctFallbacks.length) {
              throw new Error(`Several curation branches for ${resolved.path} could not be safely ordered. Choose one; no branch was discarded.`);
            }
            if (port.saveRecoveryAlternative === undefined) {
              throw new Error(`The curation branches for ${resolved.path} cannot be safely compared, and this host cannot save alternative copies.`);
            }
            for (let index = 0; index < distinctFallbacks.length; index += 1) {
              if (index === selectedIndex) continue;
              const alternative = distinctFallbacks[index]!;
              const saved = await port.saveRecoveryAlternative(uri, "curation-journal", alternative.decoded.bytes, `branch-${alternative.index + 1}`);
              if (saved === undefined || createDocumentIdentity(folder.key, saved.path).key === identity.key) {
                throw new Error(`The alternative curation branch for ${resolved.path} was not saved; all original branches remain available.`);
              }
            }
            selectedFallback = distinctFallbacks[selectedIndex]!;
          }
          refusedFallback = selectedFallback.entry;
          fallbackDecoded = selectedFallback.decoded;
          fallbackDecodeError = null;
        }
        fallbackOwnerMatches = fallbackDecoded?.owner === null
          || (fallbackDecoded?.owner?.projectId === folder.key && fallbackDecoded.owner.path === resolved.path);
        fallbackHasOtherOwner = fallbackDecoded !== null && (
          (fallbackDecoded.pending !== null && fallbackDecoded.pending.path !== resolved.path)
          || (fallbackDecoded.owner !== null && !fallbackOwnerMatches)
        );
        fallbackMatchesPath = fallbackDecoded !== null && fallbackDecoded.pending !== null
          && fallbackDecoded.pending.path === resolved.path && fallbackOwnerMatches;
        if (fallbackDecodeError !== null) {
          port.reportError?.(`The retained Revert recovery copy for ${resolved.path} is invalid: ${fallbackDecodeError instanceof Error ? fallbackDecodeError.message : String(fallbackDecodeError)}.`);
        } else if (fallbackHasOtherOwner) {
          port.reportError?.(`The retained Revert recovery copy belongs to ${fallbackDecoded!.pending!.path}, not ${resolved.path}; it was preserved for its original project.`);
        }
        if (workbenchError !== null && !fallbackMatchesPath) throw workbenchError;
        const selectedFallback = fallbackDecoded;
        const comparableFallback = selectedFallback === null
          || workbenchDecoded?.historyId === null
          || workbenchDecoded?.historyId === undefined
          ? null
          : matchingFallbacks.find(({ decoded }) => decoded.historyId === workbenchDecoded.historyId
            && decoded.owner?.projectId === folder.key && decoded.owner.path === resolved.path
            && sameRecoverySnapshot(decoded, selectedFallback))?.decoded ?? null;
        const orderingFallback = comparableFallback;
        const sameOwnerAndHistory = fallbackMatchesPath
          && orderingFallback !== null
          && orderingFallback.owner !== null
          && orderingFallback.owner.projectId === folder.key
          && orderingFallback.owner.path === resolved.path
          && orderingFallback.historyId !== null
          && workbenchBackup !== undefined
          && workbenchDecoded !== null
          && workbenchDecoded.owner !== null
          && workbenchDecoded.owner.projectId === folder.key
          && workbenchDecoded.owner.path === resolved.path
          && workbenchDecoded.historyId === orderingFallback.historyId
          && (workbenchDecoded.pending === null || workbenchDecoded.pending.path === resolved.path);
        const revisionsComparable = sameOwnerAndHistory
          && orderingFallback !== null
          && workbenchDecoded !== null
          && orderingFallback.modelRevision !== null
          && workbenchDecoded.modelRevision !== null
          && orderingFallback.modelRevision !== workbenchDecoded.modelRevision;
        const workbenchCanSupersedeJournal = revisionsComparable
          && orderingFallback !== null
          && workbenchDecoded !== null
          && workbenchDecoded.modelRevision! > orderingFallback.modelRevision!;
        const identicalRecoverySources = fallbackMatchesPath
          && fallbackDecoded !== null
          && workbenchDecoded !== null
          && sameRecoverySnapshot(fallbackDecoded, workbenchDecoded);
        const recoveryConflict = fallbackMatchesPath
          && workbenchBackup !== undefined
          && workbenchDecoded !== null
          && !revisionsComparable
          && !identicalRecoverySources;
        let selectedConflictSource: "journal" | "workbench" | null = null;
        if (recoveryConflict) {
          const choice = await port.quickPick([
            { id: "journal", label: "Recover retained curation copy", description: "Save the VS Code backup as a separate recovery file first." },
            { id: "workbench", label: "Recover VS Code backup", description: "Save the retained curation copy as a separate recovery file first." },
            { id: "cancel", label: "Cancel and keep both recovery sources" },
          ], `Two versions of ${resolved.path} have no shared editing history or reliable order.`);
          if (choice !== "journal" && choice !== "workbench") {
            throw new Error(`Two recovery versions of ${resolved.path} could not be safely ordered. Choose a source to open; no version was discarded.`);
          }
          const alternative = choice === "journal" ? workbenchDecoded! : fallbackDecoded!;
          const source = choice === "journal" ? "workbench-backup" : "curation-journal";
          if (port.saveRecoveryAlternative === undefined) {
            throw new Error(`The recovery sources for ${resolved.path} cannot be safely compared, and this host cannot save the alternative copy.`);
          }
          const saved = await port.saveRecoveryAlternative(uri, source, alternative.bytes);
          if (saved === undefined || createDocumentIdentity(folder.key, saved.path).key === identity.key) {
            throw new Error(`The alternative recovery copy for ${resolved.path} was not saved; both original recovery sources remain available.`);
          }
          selectedConflictSource = choice;
        }
        const journalFirst = fallbackMatchesPath && (selectedConflictSource === "journal"
          || (selectedConflictSource === null && !workbenchCanSupersedeJournal));
        const candidates: { readonly bytes: Uint8Array; readonly fromJournal: boolean }[] = [];
        if (selectedConflictSource !== null) {
          candidates.push(selectedConflictSource === "journal"
            ? { bytes: refusedFallback!.bytes, fromJournal: true }
            : { bytes: workbenchBackup!, fromJournal: false });
        } else {
          if (journalFirst) candidates.push({ bytes: refusedFallback!.bytes, fromJournal: true });
          if (workbenchBackup !== undefined) candidates.push({ bytes: workbenchBackup, fromJournal: false });
          if (fallbackMatchesPath && !journalFirst) candidates.push({ bytes: refusedFallback!.bytes, fromJournal: true });
        }
        let recovered: Awaited<ReturnType<typeof recoverDocument>> | null = null;
        let recoveredFromJournal = false;
        let recoveryFailure: unknown = workbenchError;
        for (const candidate of candidates) {
          try {
            const attempt = await recoverDocument(kind, workspace.storage, identity, candidate.bytes);
            if (attempt.ok) {
              recovered = attempt;
              recoveredFromJournal = candidate.fromJournal;
              break;
            }
            recoveryFailure = new Error(attempt.error.error.message);
          } catch (error) {
            recoveryFailure = error;
          }
        }
        if (recovered?.ok) {
          if (!workspace.adopt(recovered.document, recovered.pending)) throw new Error(`${path} is already open in another editor under another spelling.`);
          let rollbackAdoption = () => workspace.release(recovered!.document);
          let committed = false;
          try {
            const sourceTile = pendingSourceTiles.get(identity.key);
            const owner = await owningProjectOwner(fs, folder.key, recovered.document.identity.path, recovered.document.kind === "main" ? recovered.document.identity.path : undefined);
            const layout = owner?.layout ?? { projectFolder: "" };
            const browserSession = browserSessionFor(project, folder, owner?.mainPath ?? null);
            const curationPort = await curationPortFor(folder, fs, workspace, recovered.document.identity.path);
            const document = new GameDocument(uri, recovered.document, workspace, fs, navigation, port, fire, browserSession, () => {
              if (openDocuments.get(recovered.document.identity.key)?.model === recovered.document) openDocuments.delete(recovered.document.identity.key);
              hostDocuments.delete(recovered.document);
            }, sourceTile ?? null, layout, curationPort, recovered.modelRevision);
            rollbackAdoption = () => document.dispose();
            const legacyFallback = matchingFallbacks.find(({ entry }) => entry.legacy)?.entry;
            const matchingLegacyJournal = fallbackMatchesPath && (Boolean(refusedFallback?.legacy) || Boolean(fallbackDecoded?.legacyJournal));
            const retireJournal = fallbackMatchesPath
              && (selectedConflictSource === "workbench" || (workbenchCanSupersedeJournal && !recoveredFromJournal));
            const supersededFallbacks = fallbackMatchesPath && fallbackDecoded !== null
              ? matchingFallbacks.filter(({ decoded }) =>
                (decoded.historyId !== null && decoded.historyId === fallbackDecoded!.historyId)
                || sameRecoverySnapshot(decoded, fallbackDecoded!))
              : [];
            if (recovered.pending !== null) {
              document.noteRefusedRevertBackup(
                matchingLegacyJournal,
                recovered.modelRevision ?? undefined,
                legacyFallback?.bytes ?? (refusedFallback?.legacy ? refusedFallback.bytes : null),
                supersededFallbacks.map(({ entry, decoded }) => ({ bytes: entry.bytes, legacy: entry.legacy, historyId: decoded.historyId })),
              );
              let journalRefreshed = false;
              try {
                await document.refreshRefusedRevertBackup();
                journalRefreshed = true;
              } catch (error) {
                port.reportError?.(`The retained Revert recovery copy for ${resolved.path} could not be refreshed: ${error instanceof Error ? error.message : String(error)}. It remains available, but newer changes may not survive a restart.`);
              }
              if (journalRefreshed) {
                for (const candidate of supersededFallbacks) {
                  try { await retireFallbackCopy(candidate.entry, candidate.decoded.historyId); }
                  catch (error) { port.reportError?.(`Could not retire a superseded Revert recovery copy for ${resolved.path}: ${error instanceof Error ? error.message : String(error)}`); }
                }
              }
            } else if (retireJournal) {
              const supersededCopies = matchingFallbacks.filter(({ decoded }) =>
                (workbenchCanSupersedeJournal
                  && decoded.historyId === orderingFallback?.historyId
                  && decoded.modelRevision !== null
                  && workbenchDecoded !== null
                  && workbenchDecoded.modelRevision !== null
                  && decoded.modelRevision < workbenchDecoded.modelRevision)
                || (selectedConflictSource === "workbench"
                  && workbenchDecoded !== null && sameRecoverySnapshot(decoded, workbenchDecoded)));
              for (const candidate of supersededCopies) {
                try { await retireFallbackCopy(candidate.entry, candidate.decoded.historyId); }
                catch (error) { port.reportError?.(`Could not retire a superseded Revert recovery copy for ${resolved.path}: ${error instanceof Error ? error.message : String(error)}`); }
              }
              if (refusedFallback !== undefined) {
                try { await retireFallbackCopy(refusedFallback, fallbackDecoded?.historyId ?? null); }
                catch (error) { port.reportError?.(`Could not retire the superseded Revert recovery copy for ${resolved.path}: ${error instanceof Error ? error.message : String(error)}`); }
              }
            } else if (refusedFallback !== undefined && !fallbackHasOtherOwner && !refusedFallback.legacy && (fallbackDecodeError !== null || fallbackDecoded?.pending === null)) {
              try { await retireFallbackCopy(refusedFallback, fallbackDecoded?.historyId ?? null); }
              catch (error) { port.reportError?.(`Could not remove the invalid Revert recovery copy for ${resolved.path}: ${error instanceof Error ? error.message : String(error)}`); }
            }
            pendingSourceTiles.delete(identity.key);
            hostDocuments.set(document.model, document);
            openDocuments.set(document.model.identity.key, document);
            if (backupId === undefined && recoveredFromJournal && recovered.pending !== null) {
              const notifyDirty = () => port.markContentChanged?.(document);
              if (port.scheduleAfterCustomDocumentOpen === undefined) setTimeout(notifyDirty, 0);
              else port.scheduleAfterCustomDocumentOpen(notifyDirty);
            }
            committed = true;
            return document;
          } finally {
            if (!committed) rollbackAdoption();
          }
        }
        if (backupId !== undefined && !workbenchBackupRetired) {
          if (workbenchError !== null && !fallbackMatchesPath) throw workbenchError;
          throw new Error(`${nameOf(uri)}: ${recoveryFailure instanceof Error ? recoveryFailure.message : "The custom editor backup could not be recovered."}`);
        }
        if (fallbackMatchesPath) {
          port.reportError?.(`The retained Revert recovery copy for ${resolved.path} is invalid: ${recoveryFailure instanceof Error ? recoveryFailure.message : "The recovery envelope is invalid."}. The disk version will be opened.`);
          if (!refusedFallback!.legacy) {
            try { await retireFallbackCopy(refusedFallback!, fallbackDecoded?.historyId ?? null); }
            catch (error) { port.reportError?.(`Could not remove the invalid Revert recovery copy for ${resolved.path}: ${error instanceof Error ? error.message : String(error)}`); }
          }
        } else if (refusedFallback !== undefined && !fallbackHasOtherOwner && !refusedFallback.legacy) {
          try { await retireFallbackCopy(refusedFallback, fallbackDecoded?.historyId ?? null); }
          catch (error) { port.reportError?.(`Could not remove the invalid Revert recovery copy for ${resolved.path}: ${error instanceof Error ? error.message : String(error)}`); }
        }
      }
      const known = new Set(workspace.documents());
      const opened = await workspace.open(path);
      if (!opened.ok) {
        throw new Error(opened.error.kind === "case-conflict" || opened.error.kind === "unsupported" ? opened.error.message : `${nameOf(uri)}: ${opened.error.error.message}`);
      }
      // VS Code opens one custom document per URI. A second URI that folds to an open document (another spelling of its
      // path) would be a second working copy of one model, so it is refused rather than opened twice (D1.2).
      if (known.has(opened.document)) {
        throw new Error(`${path} is already open as ${opened.document.identity.path}; one file is opened once.`);
      }
      const sourceTile = pendingSourceTiles.get(opened.document.identity.key);
      const owner = await owningProjectOwner(fs, folder.key, opened.document.identity.path, opened.document.kind === "main" ? opened.document.identity.path : undefined);
      const layout = owner?.layout ?? { projectFolder: "" };
      const browserSession = browserSessionFor(project, folder, owner?.mainPath ?? null);
      const curationPort = await curationPortFor(folder, fs, workspace, opened.document.identity.path);
      const document = new GameDocument(uri, opened.document, workspace, fs, navigation, port, fire, browserSession, () => {
        if (openDocuments.get(opened.document.identity.key)?.model === opened.document) openDocuments.delete(opened.document.identity.key);
        hostDocuments.delete(opened.document);
      }, sourceTile ?? null, layout, curationPort);
      hostDocuments.set(document.model, document);
      openDocuments.set(document.model.identity.key, document);
      return document;
    },
    async saveCustomDocument(document) {
      const result = await document.save();
      if (!result.ok) throw new Error(result.failure.message);
    },
    async saveCustomDocumentAs(document, destination) {
      await document.withSaveLock(async (saveLock) => {
        // VS Code's save dialog has already chosen the destination and confirmed replacing an existing file (D3.4).
        // Edits the webview accepted but has not sent are part of the copy (#2613).
        const unsettled = await document.settleViews("explicit", saveLock);
        if (unsettled !== null) throw new Error(`Could not save ${nameOf(destination)}: ${unsettled.replace(/\.+$/, "")}. Nothing was written.`);
        const folder = port.folderOf(destination);
        if (folder === undefined) throw new Error(`${nameOf(destination)} is outside the open workspace folders; Save As saves inside a project. Nothing was written.`);
        // A multi-root workspace has one project per folder; refuse a cross-project copy before touching the other project
        // (ADR 0022 D1.1, D14.7, #2206).
        if (folder.key !== document.model.identity.projectId) {
          throw new Error(`${nameOf(destination)} is in another workspace folder (${nameOf(folder.uri) || folder.uri.path}); Save As saves inside the project of ${document.model.identity.path}. Nothing was written.`);
        }
        const project = projectIn(folder, destination);
        let copiedRevision: number | null = null;
        const copy = async (): Promise<void> => {
          const resolved = await resolveDocumentPath(project.fs, project.path);
          if (!resolved.ok) throw new Error(resolved.kind === "case-conflict" ? resolved.message : `Could not check ${project.path}: ${resolved.error.message}`);
          const identity = createDocumentIdentity(folder.key, resolved.path);
          if (project.workspace.documents().some((open) => open.identity.key === identity.key && open !== document.model)) {
            throw new Error(`${resolved.path} is open in another editor; close it before saving another document over it. Nothing was written.`);
          }
          const copied = document.model.getSnapshot();
          copiedRevision = document.model.editRevision;
          // Workspace storage retains an existing destination's prior bytes in history (D12.10 items 4 and 6).
          const result = await project.workspace.saveCopy(document.model, identity);
          if (!result.ok) throw new Error(result.failure.message);
          // VS Code replaces the source tab once this resolves. Late settlement can hand over an edit the copy lacks.
          const late = await document.settleViewsOutcome("guard", saveLock);
          if (late.message !== null) throw new Error(`${resolved.path} was written, but ${document.model.identity.path} ${late.refused ? "still holds text typed during Save As" : "could not hand over its latest edits"} and remains open: ${late.message.replace(/\.+$/, "")}.`);
          if (!sameRevision(document.model.getSnapshot(), copied)) {
            throw new Error(`${resolved.path} was written, but ${document.model.identity.path} changed during Save As and remains open with its work.`);
          }
        };
        if (kindForPath(project.path)?.id === "tileset") await withTilesetProjectWriteLock(folder.key, copy);
        else await copy();
        if (copiedRevision === null) throw new Error(`Could not save ${document.model.identity.path}: the source revision was not captured.`);
        await document.clearRefusedRevertBackup();
        if (document.model.editRevision !== copiedRevision) {
          throw new Error(`${document.model.identity.path} changed while retiring its Revert recovery copy after Save As; the newer edits remain open.`);
        }
      });
    },
    async revertCustomDocument(document) {
      // Native Revert clears its dirty marker without awaiting this callback; refused curation must reassert the marker
      // with a content-change event (not a fabricated Undo entry) and report its reason through the host.
      const workspace = workspaceFor(folderOfDocument(document)).workspace;
      const pendingCuration = workspace.curationPending(document.model.identity.path);
      if (await document.runReviewedRevertFromWorkbench()) return;
      if (pendingCuration !== null) {
        const discardSnapshot = document.createRefusedRevertBackupSnapshot(pendingCuration);
        const refuse = async (message: string): Promise<never> => {
          await document.restoreDirtyAfterRefusedNativeRevert(message);
          throw new Error(message);
        };
        const unsettled = await document.settleViews("query");
        if (unsettled !== null) return await refuse(`Could not discard ${document.model.identity.path}: ${unsettled}. Nothing was reverted.`);
        const currentPending = workspace.curationPending(document.model.identity.path);
        if (currentPending === null
          || currentPending.groupId !== pendingCuration.groupId
          || currentPending.acceptedEditId !== pendingCuration.acceptedEditId
          || currentPending.acceptedRevision !== pendingCuration.acceptedRevision) {
          return await refuse(`The curation state for ${document.model.identity.path} changed before Revert. Nothing was discarded.`);
        }
        let discarded: RevertOutcome;
        try {
          discarded = await document.runInsideDeliveredNativeRevert(
            () => workspace.discardCurationPending(document.model.identity.path, pendingCuration.acceptedEditId),
          );
        } catch (error) {
          return await refuse(error instanceof Error ? error.message : String(error));
        }
        if (!discarded.ok) await refuse(discarded.reason === "failed" ? discarded.failure.message : "The curation buffer was not discarded.");
        await document.discardRefusedRevertBackupSnapshot(discardSnapshot);
        await document.clearRefusedRevertBackup();
        if (workspace.curationPending(document.model.identity.path) !== null) {
          const newerEdit = await document.settleViews("query");
          if (newerEdit !== null) throw new Error(`The newer curation was retained, but its editor could not be settled: ${newerEdit}.`);
          return;
        }
        const refresh = await document.settleViews("revert");
        if (refresh !== null) throw new Error(`The curation buffer was discarded, but its editor could not be refreshed: ${refresh}.`);
        return;
      }
      const unsettled = await document.settleViews("query");
      if (unsettled !== null) {
        const message = `Could not revert ${document.model.identity.path}: ${unsettled}. Nothing was reverted.`;
        await document.restoreDirtyAfterRefusedNativeRevert(message);
        throw new Error(message);
      }
      const acceptedDuringRevert = workspace.curationPending(document.model.identity.path);
      if (acceptedDuringRevert !== null) {
        const message = `A curation was accepted for ${document.model.identity.path} while Revert was settling; nothing was discarded.`;
        await document.restoreDirtyAfterRefusedNativeRevert(message);
        throw new Error(message);
      }
      const result = await workspace.revert(document.model, "confirmed");
      if (!result.ok) {
        const message = result.reason === "failed"
          ? result.failure.message
          : `Revert was cancelled for ${document.model.identity.path}.`;
        await document.restoreDirtyAfterRefusedNativeRevert(message);
        throw new Error(message);
      }
      await document.clearRefusedRevertBackup();
      // Only a revert that really reloaded the file discards what the author typed against the old version.
      const refresh = await document.settleViews("revert");
      if (refresh !== null) throw new Error(`Could not refresh ${document.model.identity.path} after Revert: ${refresh}.`);
    },
    async backupCustomDocument(document, destination) {
      // A hot-exit backup must not commit a half-typed field: autosave leaves the gesture alone (ADR 0022 D11.2).
      const unsettled = await document.settleViews("autosave");
      if (unsettled !== null) throw new Error(`Could not back up ${document.model.identity.path}: ${unsettled}. No backup was written.`);
      try { await document.refreshRefusedRevertBackup(); }
      catch (error) {
        port.reportError?.(`The retained Revert recovery copy for ${document.model.identity.path} could not be refreshed: ${error instanceof Error ? error.message : String(error)}. The workbench backup will still be written.`);
      }
      const id = await port.writeBackup(destination, encodeBackup(document.model, workspaceFor(folderOfDocument(document)).workspace.curationPending(document.model.identity.path), document.recoveryBackupRevision, document.recoveryJournalWasLegacy, document.recoveryHistoryId));
      document.rememberBackup(destination);
      return { id, delete: async () => { const wasCurrent = document.forgetBackup(destination); await document.backupsSettled(); await port.deleteBackup(destination); if (wasCurrent) document.backupWasDeleted(); } };
    },
    async returnFromLinkedVisit(uri) {
      const folder = port.folderOf(uri);
      if (folder === undefined) return { ok: false, message: "The active file is outside an open project." };
      const project = projectIn(folder, uri);
      const returned = project.visits.end();
      if (returned === null) return { ok: false, message: "There is no visit to return from." };
      const wasOpen = project.workspace.documents().some((document) => document.identity.path === returned.originPath);
      try {
        await port.openEditor(port.uriFor(folder, returned.originPath));
      } catch (error) {
        return { ok: false, message: `${returned.originPath} could not be opened: ${error instanceof Error ? error.message : String(error)}` };
      }
      return { ok: true, path: returned.originPath, message: wasOpen ? null : `${returned.originPath} was reopened.` };
    },
    workspaceFor,
    browserSessionFor(folder, mainPath) {
      return browserSessionFor(projectIn(folder, port.uriFor(folder, mainPath)), folder, mainPath);
    },
    openDocument(uri) {
      const folder = port.folderOf(uri);
      if (folder === undefined) return undefined;
      const root = folder.uri.path.replace(/\/$/, "");
      if (uri.path !== root && !uri.path.startsWith(`${root}/`)) return undefined;
      const path = uri.path === root ? "" : uri.path.slice(root.length + 1);
      return openDocuments.get(createDocumentIdentity(folder.key, path).key);
    },
    resolveCustomEditor(document, webview) {
      const curationPort = createVscodeTilesetCurationReceiver(document.curationPort);
      const publish = () => {
        void webview.postMessage({ type: "snapshot", snapshot: document.model.getSnapshot() });
        void webview.postMessage({ type: "document-revision", revision: document.model.editRevision });
      };
      const subscription = document.model.subscribe(publish);
      const browserSubscription = document.browserSession.subscribe((changes) => {
        void webview.postMessage({ type: "browser-state", changes });
      });
      const folder = port.folderOf(document.uri);
      const preferenceWatch = folder === undefined ? undefined : port.watchBoardPreferences?.(folder, () => {
        void webview.postMessage({ type: "board-preferences", preferences: document.boardPreferences() });
      });
      const detach = document.attachWebview((requestId, reason, saveLock) => webview.postMessage({
        type: "settle", requestId,
        ...(reason === undefined ? {} : { reason }),
        ...(saveLock === undefined ? {} : { saveLock }),
      }), (message) => { void webview.postMessage(message); });
      let disposed = false;
      const coalesceScope = `webview:${++nextWebviewEditScope}`;
      const messages = webview.onDidReceiveMessage(async (message: unknown) => {
        if (disposed) return;
        if (typeof message === "object" && message !== null && "type" in message && message.type === "tileset-curation") {
          const response = await handleTilesetCurationBridgeRequest(message, curationPort, () => !disposed);
          if (response !== null) await webview.postMessage(response);
          return;
        }
        if (!isEditorHostRequest(message)) return;
        const scopedMessage = scopeEditorHostRequest(message, coalesceScope);
        if (document.model.kind === "font" && (message.type === "edit" || message.type === "workbench-history")) {
          // Order the operations at the shared document, not in an iframe awaiting replies. A history call must
          // complete in VS Code before the next stroke is registered, even if either webview receives its reply late.
          const apply = () => handleEditorHostRequest(document, scopedMessage, (reply) => { void webview.postMessage(reply); });
          const previous = fontOperations.get(document);
          const operation = previous === undefined ? apply() : previous.then(apply, apply);
          fontOperations.set(document, operation);
          try {
            await operation;
          } finally {
            if (fontOperations.get(document) === operation) fontOperations.delete(document);
          }
          return;
        }
        await handleEditorHostRequest(document, scopedMessage, (reply) => webview.postMessage(reply));
      });
      const disposal = webview.onDidDispose(() => {
        disposed = true;
        subscription();
        detach();
        browserSubscription();
        preferenceWatch?.dispose();
        releaseVscodeTilesetCurationPort(curationPort);
        messages.dispose();
        disposal.dispose();
      });
    },
  };
}
