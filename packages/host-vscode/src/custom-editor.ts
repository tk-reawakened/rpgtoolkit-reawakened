import { createTileDestinationService, growTilesetSheet, saveTilesetSheetBrush, withTilesetProjectWriteLock, type TileDestinationService, type TilesetArtDocument, type TilesetSheetBrushAction, type TilesetSheetGrowthAction } from "@tk-reawakened/editor-model";
import { boardPreviewRootForLayout, projectLayoutOwnerForDocumentPath, resolveReservedFolderPath, type ProjectLayout, createAnimationAuthoring, asAnimationDocument, asMainDocument, importSavedBoardAsScene, linkFor, projectLayoutOfMain, referencePath, type AnimationCommand, type AnimationBitmap, type CheckpointEntry, type CheckpointGroup, type CheckpointEnvironment, DEFAULT_EDITOR_PREFERENCES, createAssetPicker, createDocumentIdentity, createDocumentWorkspace, createVisits, customEditorViewType, customEditorViewTypes, DOCUMENT_KINDS, editorViewManifests, kindForPath, previewBoard, previewTileBitmap, resolveDocumentPath, sameRevision, type AnyDocument, type BoardPicture, type BoardPreviewRequest, type ConflictChoice, type ConflictResult, type DocumentWorkspace, type EditorPreferences, type PickOutcome, type SaveResult, type VisitReturnOpener, type VisitReturnOpenResult, type Visits, type HistoryPolicy, type HistoryReason, type RevertOutcome, type SettleFailureKind, type SettleReason } from "@tk-reawakened/editor-model";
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
  /** Only a confirmed missing backup may be replaced by a retained journal. */
  isMissingBackupError?(error: unknown): boolean;
  writeBackup(destination: Uri, bytes: Uint8Array): Promise<string>;
  deleteBackup(destination: Uri): Promise<void>;
  /** Compatibility adapter for hosts retaining a single old URI-scoped recovery copy. */
  readRefusedRevertBackup?(uri: Uri, projectId: string): Promise<{ readonly bytes: Uint8Array; readonly legacy: boolean } | undefined>;
  /** Independently published branches; no revision counter orders copies from different workbenches. */
  listRefusedRevertBackups?(uri: Uri, projectId: string, path: string): Promise<readonly { readonly id: string; readonly bytes: Uint8Array; readonly legacy: boolean }[]>;
  selectRefusedRevertBackup?(uri: Uri, projectId: string, id: string | null, document: object): void;
  retainIndependentBackup?(uri: Uri, projectId: string, bytes: Uint8Array, path: string): Promise<void>;
  /** Durably create an independent root before handing a recovered document to the workbench. */
  forkRefusedRevertBackup?(uri: Uri, projectId: string, bytes: Uint8Array, path: string): Promise<string>;
  /** Show this exact candidate's contents before asking the author to forget it. */
  previewRecoveryCopy?(uri: Uri, bytes: Uint8Array): Promise<boolean>;
  /** Retire the explicitly selected stored snapshot, leaving every other branch untouched. */
  retireRefusedRevertBackup?(uri: Uri, projectId: string, id: string, path: string, beforePublication: () => Promise<void>): Promise<void>;
  /** Append a document-specific recovery snapshot; zero-length bytes retire only its current branch. */
  writeRefusedRevertBackup?(uri: Uri, projectId: string, bytes: Uint8Array, cleanupLegacy: boolean, document: object, path: string): Promise<void>;
  /** Legacy cleanup, if the host can establish safe ownership. */
  deleteRefusedRevertBackup?(uri: Uri, projectId: string, includeLegacy?: boolean): Promise<void>;
  deleteLegacyRefusedRevertBackup?(uri: Uri): Promise<void>;
  /** Schedule a dirty notification after VS Code registers a journal-only recovered custom document. */
  scheduleAfterCustomDocumentOpen?(document: GameDocument<Uri>, callback: () => void): void;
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

/**
 * The document kinds each custom-editor manifest view type is permitted to dirty, and the view types this host
 * registers: both projected from the kind registry (ADR 0026 decision 7), so a new kind reaches this host by naming a
 * registered view and never by editing a list here.
 */
export const DOCUMENT_KINDS_BY_VIEW_TYPE: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  editorViewManifests(DOCUMENT_KINDS).flatMap((view) =>
    view.provider === "document" && view.customEditor !== null ? [[view.customEditor.viewType, view.kinds] as const] : []),
);

/** The view types this binary custom-document provider serves, in manifest order. */
export const VIEW_TYPES: readonly string[] = customEditorViewTypes(DOCUMENT_KINDS, "document");

/** The document kinds `viewType` is permitted to dirty; an unregistered view type has none. */
export function documentKindsForViewType(viewType: string): readonly string[] {
  return DOCUMENT_KINDS_BY_VIEW_TYPE[viewType] ?? [];
}

/** Artwork sources use VS Code's native TextDocument rather than this binary custom-document event stream. */
export const NATIVE_ARTWORK_SOURCE_VIEW_TYPE = customEditorViewType("artwork-source");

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
  #refusedRevertBackupQueue: Promise<void> = Promise.resolve();
  #refusedRevertBackupWriteScheduled = false;
  #refusedRevertBackupWriteAgain = false;
  #recoveryBackupRevision = 0;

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

  /** The guard this document's owning workspace holds, even if the open workspace folders later change. */
  curationPending(): CurationPendingState | null {
    return this.#workspace.curationPending(this.model.identity.path);
  }

  /** Discard through the owning workspace, even if the open workspace folders later change. */
  discardCurationPending(acceptedEditId: string): Promise<RevertOutcome> {
    return this.#workspace.discardCurationPending(this.model.identity.path, acceptedEditId);
  }

  /** Revert through the owning workspace, even if the open workspace folders later change. */
  revert(confirmation: "ask" | "confirmed" = "ask"): Promise<RevertOutcome> {
    return this.#workspace.revert(this.model, confirmation);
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
  noteRefusedRevertBackup(legacy = false, revision?: number): void {
    this.#hasRefusedRevertBackup = true;
    this.#legacyRefusedRevertBackup ||= legacy;
    this.#recoveryBackupRevision = Math.max(this.#recoveryBackupRevision, this.model.editRevision, revision ?? 0);
  }
  async refreshRefusedRevertBackup(): Promise<void> {
    if (!this.#hasRefusedRevertBackup) return;
    const pending = this.#workspace.curationPending(this.model.identity.path);
    if (pending === null) {
      // A save or a later edit must not publish a retirement marker for a retained copy.
      // Keep it for explicit review/Forget; explicit discard and Revert clear it separately.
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
              await write(this.uri, this.model.identity.projectId, new Uint8Array(), this.#legacyRefusedRevertBackup, this, this.model.identity.path);
              if (this.#port.deleteRefusedRevertBackup !== undefined) {
                await this.#port.deleteRefusedRevertBackup(this.uri, this.model.identity.projectId, this.#legacyRefusedRevertBackup);
              }
              this.#hasRefusedRevertBackup = false;
              this.#legacyRefusedRevertBackup = false;
              return;
            }
            const legacyJournal = this.#legacyRefusedRevertBackup;
            await write(this.uri, this.model.identity.projectId, encodeBackup(this.model, latestPending, this.#recoveryBackupRevision, legacyJournal), false, this, this.model.identity.path);
            if (legacyJournal && this.#port.deleteLegacyRefusedRevertBackup !== undefined) {
              await this.#port.deleteLegacyRefusedRevertBackup(this.uri);
              this.#legacyRefusedRevertBackup = false;
              await write(this.uri, this.model.identity.projectId, encodeBackup(this.model, latestPending, this.#recoveryBackupRevision, false), false, this, this.model.identity.path);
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
  async clearRefusedRevertBackup(): Promise<void> {
    if (!this.#hasRefusedRevertBackup) return;
    this.#hasRefusedRevertBackup = false;
    this.#refusedRevertBackupWriteAgain = false;
    const includeLegacy = this.#legacyRefusedRevertBackup;
    const clear = this.#refusedRevertBackupQueue.catch(() => undefined).then(async () => {
      if (this.#port.writeRefusedRevertBackup !== undefined) {
        await this.#port.writeRefusedRevertBackup(this.uri, this.model.identity.projectId, new Uint8Array(), includeLegacy, this, this.model.identity.path);
      }
      if (this.#port.deleteRefusedRevertBackup !== undefined) {
        await this.#port.deleteRefusedRevertBackup(this.uri, this.model.identity.projectId, includeLegacy);
      }
    });
    this.#refusedRevertBackupQueue = clear;
    try {
      await clear;
      this.#legacyRefusedRevertBackup = false;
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
        await this.#port.writeBackup(destination, encodeBackup(this.model, this.#workspace.curationPending(this.model.identity.path), this.#recoveryBackupRevision, this.#legacyRefusedRevertBackup));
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
      const result = await this.runInsideDeliveredNativeRevert(request.run);
      request.result = result;
      if (!result.ok) {
        const message = result.reason === "failed" ? result.failure.message : "The curation buffer was not discarded.";
        await this.restoreDirtyAfterRefusedNativeRevert(message);
        throw new Error(message);
      }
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
    this.#disposed = true;
    this.#workspace.release(this.model, this.#hostSaveWorkflow());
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

  /** The project-wide visits store drives linked-return availability in host-provided views. */
  get visits(): Pick<Visits, "getSnapshot" | "subscribe"> {
    return this.#navigation.visits(this);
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
      const result = await this.#save(saveLock);
      // Keep the retained Revert recovery copy after an ordinary save. The VS Code host has no
      // cross-window lease or atomic check-and-retire, so an automatic retirement can hide a copy
      // written by another window. The copy is reviewed and forgotten explicitly from Project
      // Recovery once its saved bytes are verified. See #4767 and #4777.
      this.#saves += 1;
      this.#lastSave = result;
      return result;
    });
  }

  #nextSaveLock = 0;
  readonly #saveLocks = new Set<number>();
  readonly #saveWorkflowSettlers = new Map<number, Promise<void>>();
  #disposed = false;

  #hostSaveWorkflow(): Promise<void> | undefined {
    const active = [...this.#saveWorkflowSettlers.values()];
    return active.length === 0 ? undefined : Promise.all(active).then(() => undefined);
  }

  /** A late-opening split inherits the active locks before its form becomes editable. */
  activeSaveLocks(): readonly number[] {
    return [...this.#saveLocks];
  }

  /** Keep the views locked until this particular write finishes, even if saves overlap. */
  async withSaveLock<T>(operation: (saveLock: number) => Promise<T>): Promise<T> {
    if (this.#disposed) throw new Error(`Cannot save disposed document ${this.model.identity.path}.`);
    const saveLock = ++this.#nextSaveLock;
    let resolveWorkflow!: () => void;
    const done = new Promise<void>((resolve) => { resolveWorkflow = resolve; });
    this.#saveLocks.add(saveLock);
    this.#saveWorkflowSettlers.set(saveLock, done);
    try {
      return await operation(saveLock);
    } finally {
      this.#saveLocks.delete(saveLock);
      for (const view of this.#views) view.notify?.({ type: "unlock", saveLock });
      this.#saveWorkflowSettlers.delete(saveLock);
      resolveWorkflow();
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
  visits(origin: GameDocument<Uri>): Pick<Visits, "getSnapshot" | "subscribe">;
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
  /** Drop the latest visit of the project without opening anything, for an origin that cannot be opened. */
  forgetLinkedVisit(uri: Uri): { readonly message: string };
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
  const openingDocuments = new Set<string>();
  /** A source visit's one-based tile by document identity, until the editor VS Code is opening has been created. */
  const pendingSourceTiles = new Map<string, number>();
  /**
   * Bring a visit's origin back through VS Code's own open. VS Code can refuse for a moment, for example while the origin
   * is still being saved and closed, so the visit is given up only when the project no longer has the file. A save can
   * also replace the file, so a file that looks missing is looked for once more.
   */
  const openOrigin = (project: { readonly fs: FileSystemService; readonly workspace: DocumentWorkspace }, folder: WorkspaceFolderLike<Uri>): VisitReturnOpener =>
    async (path, openDocument) => {
      const refused = async (message: string): Promise<VisitReturnOpenResult> => {
        const missing = async (): Promise<boolean> => {
          const resolved = await resolveDocumentPath(project.fs, path);
          return resolved.ok && !resolved.exists;
        };
        return { ok: false, message, originMissing: await missing() && await missing() };
      };
      try {
        await port.openEditor(port.uriFor(folder, path));
      } catch (error) {
        return await refused(error instanceof Error ? error.message : String(error));
      }
      const document = openDocument ?? project.workspace.documents().find((candidate) => candidate.identity.path === path);
      return document === undefined ? await refused("it did not open in an RPG Toolkit editor") : { ok: true, document };
    };
  const returnToOrigin = async (project: Project, folder: WorkspaceFolderLike<Uri>): Promise<ReturnOutcome> => {
    const returned = await project.visits.returnFromVisit(openOrigin(project, folder));
    if (returned.ok) return { ok: true, path: returned.document.identity.path, message: returned.message };
    return { ok: false, message: returned.reason === "origin-unavailable" ? `${returned.message} To stop returning there, run “Forget return”.` : returned.message };
  };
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
      // No visit is recorded until the workbench confirms the target editor opened.
      pendingSourceTiles.delete(key);
      return { ok: false, message: `${path} could not be opened: ${error instanceof Error ? error.message : String(error)}` };
    }
    project.visits.begin(origin.model.identity.path, path);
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
    visits(origin) {
      const folder = folderOfDocument(origin);
      return projectIn(folder, origin.uri).visits;
    },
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
      return returnToOrigin(projectIn(folder, origin.uri), folder);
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
      const openingKey = createDocumentIdentity(folder.key, path).key;
      if (openingDocuments.has(openingKey) || workspace.documents().some((document) => document.identity.key === openingKey)) {
        throw new Error(`${path} is already open or opening under another spelling.`);
      }
      openingDocuments.add(openingKey);
      try {
      let refusedFallback: { readonly bytes: Uint8Array; readonly legacy: boolean } | undefined;
      let selectedWorkbench = true;
      let selectedJournalId: string | null = null;
      let savedWorkbench: Uint8Array | undefined;
      let missingWorkbenchBackup = false;
      let selectedRecoveryPath: string | undefined;
      if (port.listRefusedRevertBackups !== undefined) {
        const resolved = await resolveDocumentPath(fs, path);
        if (!resolved.ok) throw new Error(resolved.kind === "case-conflict" ? resolved.message : resolved.error.message);
        selectedRecoveryPath = resolved.path;
        const listBranches = async () => (await port.listRefusedRevertBackups!(uri, folder.key, resolved.path)).filter((branch) => {
          const decoded = decodeBackup(branch.bytes);
          if (decoded.pending === null) throw new RecoveryCleanupPendingError(`A retained recovery copy for ${resolved.path} has no curation authority. It was kept and the file was not opened.`);
          if (decoded.pending.path !== resolved.path) {
            if (branch.legacy) return false;
            throw new RecoveryCleanupPendingError(`The retained recovery copy belongs to ${decoded.pending.path}, but the current file is ${resolved.path}. Its spelling or ownership changed; the copy was kept and the file was not opened.`);
          }
          return true;
        });
        let branches = await listBranches();
        if (backupId !== undefined) {
          try { savedWorkbench = await port.readBackup(backupId); }
          catch (error) {
            if (port.isMissingBackupError?.(error) !== true || branches.length === 0) throw error;
            missingWorkbenchBackup = true;
            port.reportError?.(`The VS Code backup for ${resolved.path} is missing; choose a retained recovery copy instead.`);
          }
        }
        const same = (branchBytes: Uint8Array, workbenchBytes: Uint8Array) => {
          if (branchBytes.byteLength === workbenchBytes.byteLength && branchBytes.every((byte, index) => byte === workbenchBytes[index])) return true;
          const branch = decodeBackup(branchBytes);
          const workbench = decodeBackup(workbenchBytes);
          if (workbench.pending !== null || branch.pending === null || branch.pending.authorityExactAtBackup) return false;
          if (branch.bytes.length !== workbench.bytes.length || branch.bytes.some((byte, index) => byte !== workbench.bytes[index])) return false;
          const keys = Object.keys(branch.held);
          return keys.length === Object.keys(workbench.held).length
            && keys.every((key) => branch.held[key]?.text === workbench.held[key]?.text && branch.held[key]?.message === workbench.held[key]?.message);
        };
        // A retained copy whose checkpoint has a durable write receipt and whose accepted bytes are the
        // bytes on disk is a successfully reviewed repair, not an unresolved conflict. Keep it (the host
        // cannot prove cross-window retirement is safe), but let the normal saved file open without
        // forcing the old buffer, and allow explicit Forget after its preview. (#4767, #4777)
        const savedBranchIds = async (current: readonly { readonly id: string; readonly bytes: Uint8Array; readonly legacy: boolean }[]): Promise<ReadonlySet<string>> => {
          const saved = new Set<string>();
          if (current.length === 0) return saved;
          const groups = await workspace.checkpoints.list();
          const disk = await workspace.storage.readProject(folder.key, resolved.path);
          if (!groups.ok || !disk.ok) return saved;
          for (const branch of current) {
            const pending = decodeBackup(branch.bytes).pending;
            if (pending === null) continue;
            const group = groups.value.find((entry): entry is CheckpointGroup => "files" in entry && entry.id === pending.groupId);
            const file = group?.files.find((entry) => entry.path === pending.path && entry.status === "written" && entry.writeReceipt === true);
            if (file === undefined) continue;
            if (disk.value.length === pending.acceptedBuffer.length
              && disk.value.every((byte, index) => byte === pending.acceptedBuffer[index])) saved.add(branch.id);
          }
          return saved;
        };
        let saved = await savedBranchIds(branches);
        let choice: string | undefined;
        for (;;) {
          const choices: { id: string; label: string; description: string }[] = [];
          if (savedWorkbench !== undefined && !branches.some((branch) => same(branch.bytes, savedWorkbench!))) {
            choices.push({ id: "workbench", label: "VS Code workbench backup", description: "Unsaved work from this window" });
          }
          if (saved.size > 0 && savedWorkbench === undefined) {
            choices.push({ id: "disk", label: "Open the saved file", description: "The saved bytes are on disk; a retained recovery copy is kept for explicit review or removal." });
          }
          choices.push(...branches.map((branch, index) => saved.has(branch.id)
            ? { id: branch.id, label: `Open saved recovery copy ${index + 1}`, description: `The saved bytes are durable; this retained copy can be forgotten after review. ${branch.id}` }
            : { id: branch.id, label: `Open retained recovery copy ${index + 1} (possible duplicate)`, description: `May belong to another window. ${branch.id}` }));
          if (port.retireRefusedRevertBackup !== undefined) {
            choices.push(...branches.map((branch, index) => ({ id: `forget:${branch.id}`, label: `Forget retained recovery copy ${index + 1}`, description: `Permanently retire this copy; another window may rely on it. ${branch.id}` })));
          }
          choice = choices[0]?.id;
          if (choices.length > 1) {
            choice = await port.quickPick(choices, `Choose the unsaved copy to open, or resolve a possible duplicate for ${resolved.path}`);
            if (choice === undefined) throw new RecoveryCleanupPendingError(`Recovery of ${resolved.path} was cancelled; no further copies were removed.`);
          }
          if (choice === undefined || !choice.startsWith("forget:")) break;
          const id = choice.slice("forget:".length);
          const toForget = branches.find((branch) => branch.id === id);
          if (toForget === undefined) throw new RecoveryCleanupPendingError(`That recovery copy is no longer available.`);
          if (port.previewRecoveryCopy === undefined || !await port.previewRecoveryCopy(uri, toForget.bytes)) {
            throw new RecoveryCleanupPendingError(`Recovery preview was closed without a decision; no further copies were removed.`);
          }
          const confirm = await port.quickPick([
            { id: "keep", label: "Keep this recovery copy" },
            { id: "forget", label: "Permanently forget this recovery copy", description: "Another window may rely on it. Other copies are not removed." },
          ], `Another window may rely on this copy. Permanently forget only ${id}?`);
          if (confirm === undefined) throw new RecoveryCleanupPendingError(`Recovery of ${resolved.path} was cancelled; no further copies were removed.`);
          if (confirm !== "forget") continue;
          const current = await resolveDocumentPath(fs, path);
          if (!current.ok || current.path !== resolved.path) throw new RecoveryCleanupPendingError(`The file spelling or ownership changed; no further copies were removed.`);
          const pending = decodeBackup(toForget.bytes).pending!;
          const validatePersisted = async () => {
            const persisted = await workspace.storage.readProject(folder.key, resolved.path);
            if (!persisted.ok) throw new RecoveryCleanupPendingError(`The persisted file cannot be read; review or repair it before forgetting this copy.`);
            const matches = (candidate: Uint8Array | null) => candidate !== null && candidate.length === persisted.value.length
              && candidate.every((byte, index) => byte === persisted.value[index]);
            if (!saved.has(id) && (matches(pending.acceptedBuffer) || matches(pending.priorUnreceiptedBuffer))) {
              throw new RecoveryCleanupPendingError(`The accepted or earlier unreceipted bytes are still on disk; durability is not confirmed. Review recovery before forgetting this copy.`);
            }
            const kind = kindForPath(resolved.path);
            if (kind === null || !kind.create(workspace.storage, createDocumentIdentity(folder.key, resolved.path), persisted.value).ok) {
              throw new RecoveryCleanupPendingError(`The persisted file cannot be decoded; review or repair it before forgetting this copy.`);
            }
          };
          await validatePersisted();
          const beforeRetirement = await resolveDocumentPath(fs, path);
          if (!beforeRetirement.ok || beforeRetirement.path !== resolved.path) throw new RecoveryCleanupPendingError(`The file spelling or ownership changed; no further copies were removed.`);
          await port.retireRefusedRevertBackup!(uri, folder.key, id, resolved.path, validatePersisted);
          branches = await listBranches();
          saved = await savedBranchIds(branches);
        }
        if (missingWorkbenchBackup && branches.length === 0) {
          throw new RecoveryCleanupPendingError(`The missing VS Code backup cannot be opened as a clean file. Close this editor and reopen ${resolved.path} without the stale backup.`);
        }
        const current = await resolveDocumentPath(fs, path);
        if (!current.ok || current.path !== resolved.path) {
          throw new RecoveryCleanupPendingError(`The file spelling or ownership changed while choosing recovery for ${resolved.path}; no further copies were removed.`);
        }
        selectedWorkbench = choice === "workbench" || (choice === undefined && savedWorkbench !== undefined);
        if (selectedWorkbench && savedWorkbench !== undefined && decodeBackup(savedWorkbench).pending === null && branches.length > 1) {
          const guards = branches.map((branch) => decodeBackup(branch.bytes).pending!);
          if (guards.some((guard) => guard.groupId !== guards[0]!.groupId || guard.acceptedEditId !== guards[0]!.acceptedEditId)) {
            throw new RecoveryCleanupPendingError(`The workbench copy for ${resolved.path} has no curation authority and the retained copies have different authorities. Choose a retained copy to review first; all copies were kept.`);
          }
        }
        const selected = branches.find((branch) => branch.id === choice);
        refusedFallback = selected ?? (selectedWorkbench ? branches[0] : undefined);
        selectedJournalId = selected?.id ?? null;
        if (selected !== undefined && savedWorkbench !== undefined && !branches.some((branch) => same(branch.bytes, savedWorkbench!))) {
          const kind = kindForPath(resolved.path);
          if (kind === null) throw new Error(`${nameOf(uri)} is not a file type the editor opens.`);
          const decoded = decodeBackup(savedWorkbench);
          if (decoded.pending !== null && decoded.pending.path !== resolved.path) {
            throw new RecoveryCleanupPendingError(`The workbench backup belongs to ${decoded.pending.path}, not ${resolved.path}; it cannot be retained under this workspace. Open the original workspace to recover it. All copies were kept.`);
          }
          let retained = savedWorkbench;
          if (decoded.pending === null) {
            const pending = decodeBackup(selected.bytes).pending;
            if (pending === null) throw new RecoveryCleanupPendingError(`Cannot preserve the workbench backup for ${resolved.path} without its curation authority.`);
            const recovered = await recoverDocument(kind, workspace.storage, createDocumentIdentity(folder.key, resolved.path), savedWorkbench);
            if (!recovered.ok) throw new Error(recovered.error.error.message);
            retained = encodeBackup(recovered.document, { ...pending, authorityExactAtBackup: false });
          }
          if (port.retainIndependentBackup === undefined) throw new RecoveryCleanupPendingError(`Cannot preserve the workbench backup for ${resolved.path}.`);
          await port.retainIndependentBackup(uri, folder.key, retained, resolved.path);
        }
      } else {
        try { refusedFallback = await port.readRefusedRevertBackup?.(uri, folder.key); }
        catch (error) {
          const message = `The retained Revert recovery copy for ${path} could not be read: ${error instanceof Error ? error.message : String(error)}.`;
          throw new RecoveryCleanupPendingError(`${message} The disk version was not opened.`);
        }
      }
      let fallbackDecoded: ReturnType<typeof decodeBackup> | null = null;
      let fallbackDecodeError: unknown = null;
      if (refusedFallback !== undefined) {
        try { fallbackDecoded = decodeBackup(refusedFallback.bytes); }
        catch (error) { fallbackDecodeError = error; }
      }
      if ((backupId !== undefined && !missingWorkbenchBackup) || refusedFallback !== undefined) {
        const resolved = await resolveDocumentPath(fs, path);
        if (!resolved.ok) throw new Error(resolved.kind === "case-conflict" ? resolved.message : `${nameOf(uri)}: ${resolved.error.message}`);
        if (selectedRecoveryPath !== undefined && resolved.path !== selectedRecoveryPath) {
          throw new RecoveryCleanupPendingError(`The file spelling or ownership changed while opening ${selectedRecoveryPath}; all copies were kept.`);
        }
        const identity = createDocumentIdentity(folder.key, resolved.path);
        const kind = kindForPath(resolved.path);
        if (kind === null) throw new Error(`${nameOf(uri)} is not a file type the editor opens.`);
        const fallbackMatchesPath = fallbackDecoded !== null && fallbackDecoded.pending !== null
          && fallbackDecoded.pending.path === resolved.path;
        const fallbackHasOtherOwner = fallbackDecoded !== null && fallbackDecoded.pending !== null
          && fallbackDecoded.pending.path !== resolved.path;
        if (fallbackDecodeError !== null) {
          port.reportError?.(`The retained Revert recovery copy for ${resolved.path} is invalid: ${fallbackDecodeError instanceof Error ? fallbackDecodeError.message : String(fallbackDecodeError)}. The file was kept.`);
        } else if (fallbackHasOtherOwner) {
          port.reportError?.(`The retained Revert recovery copy belongs to ${fallbackDecoded!.pending!.path}, not ${resolved.path}; it was preserved for its original project.`);
        } else if (fallbackDecoded !== null && fallbackDecoded.pending === null && refusedFallback !== undefined && !refusedFallback.legacy) {
          port.reportError?.(`The retained Revert recovery copy for ${resolved.path} has no pending curation state and was kept.`);
        }
        const preserveUnreadableJournal = refusedFallback !== undefined && !refusedFallback.legacy
          && (fallbackDecodeError !== null || (fallbackDecoded !== null && fallbackDecoded.pending === null));
        if (preserveUnreadableJournal && backupId === undefined) {
          throw new Error(`The retained Revert recovery copy for ${resolved.path} is incomplete or invalid and was kept. Reopen the project to review recovery before reopening this file.`);
        }
        let workbenchBackup: Uint8Array | undefined;
        let workbenchDecoded: ReturnType<typeof decodeBackup> | null = null;
        let workbenchError: unknown = null;
        if (backupId !== undefined && !missingWorkbenchBackup) {
          try {
            workbenchBackup = savedWorkbench ?? await port.readBackup(backupId);
            workbenchDecoded = decodeBackup(workbenchBackup);
          } catch (error) {
            workbenchError = error;
            workbenchBackup = undefined;
            if (fallbackMatchesPath) {
              port.reportError?.(`The VS Code backup for ${resolved.path} could not be read; the retained journal will be used.`);
            }
          }
        }
        if (workbenchError !== null && !fallbackMatchesPath) throw workbenchError;
        const journalPending = fallbackDecoded?.pending ?? null;
        const candidates: { readonly bytes: Uint8Array; readonly fromJournal: boolean }[] = [];
        if (port.listRefusedRevertBackups !== undefined) {
          if (selectedWorkbench && workbenchBackup !== undefined) candidates.push({ bytes: workbenchBackup, fromJournal: false });
          else if (fallbackMatchesPath) candidates.push({ bytes: refusedFallback!.bytes, fromJournal: true });
        } else {
          if (fallbackMatchesPath && workbenchBackup !== undefined && !(
            workbenchBackup.length === refusedFallback!.bytes.length && workbenchBackup.every((byte, index) => byte === refusedFallback!.bytes[index])
          )) throw new RecoveryCleanupPendingError(`Independent recovery copies for ${resolved.path} cannot be safely selected by this host; both were kept.`);
          if (fallbackMatchesPath) candidates.push({ bytes: refusedFallback!.bytes, fromJournal: true });
          else if (workbenchBackup !== undefined) candidates.push({ bytes: workbenchBackup, fromJournal: false });
        }
        let recovered: Awaited<ReturnType<typeof recoverDocument>> | null = null;
        let recoveredFromJournal = false;
        let journalRecoveryFailed = false;
        let recoveryFailure: unknown = workbenchError;
        for (const candidate of candidates) {
          try {
            const attempt = await recoverDocument(kind, workspace.storage, identity, candidate.bytes);
            if (attempt.ok) {
              recovered = attempt;
              recoveredFromJournal = candidate.fromJournal;
              break;
            }
            if (candidate.fromJournal) journalRecoveryFailed = true;
            recoveryFailure = new Error(attempt.error.error.message);
          } catch (error) {
            if (candidate.fromJournal) journalRecoveryFailed = true;
            recoveryFailure = error;
          }
        }
        if (recovered?.ok) {
          const current = await resolveDocumentPath(fs, path);
          if (!current.ok || current.path !== resolved.path) {
            throw new RecoveryCleanupPendingError(`The file spelling or ownership changed while recovering ${resolved.path}; all copies were kept.`);
          }
          const retainedPending = recovered.pending ?? (fallbackMatchesPath && journalPending !== null
            ? { ...journalPending, authorityExactAtBackup: false }
            : null);
          if (retainedPending !== null && port.listRefusedRevertBackups !== undefined && port.forkRefusedRevertBackup === undefined) {
            throw new RecoveryCleanupPendingError(`The host cannot preserve an independent recovery copy for ${resolved.path}; the retained copies were kept.`);
          }
          let independentJournalId: string | null = selectedJournalId;
          if (retainedPending !== null && port.forkRefusedRevertBackup !== undefined) {
            const bytes = encodeBackup(recovered.document, retainedPending, recovered.modelRevision ?? recovered.document.editRevision);
            independentJournalId = await port.forkRefusedRevertBackup(uri, folder.key, bytes, resolved.path);
          }
          if (!workspace.adopt(recovered.document, retainedPending)) throw new Error(`${path} is already open in another editor under another spelling.`);
          const sourceTile = pendingSourceTiles.get(identity.key);
          pendingSourceTiles.delete(identity.key);
          const owner = await owningProjectOwner(fs, folder.key, recovered.document.identity.path, recovered.document.kind === "main" ? recovered.document.identity.path : undefined);
          const layout = owner?.layout ?? { projectFolder: "" };
          const browserSession = browserSessionFor(project, folder, owner?.mainPath ?? null);
          const curationPort = await curationPortFor(folder, fs, workspace, recovered.document.identity.path);
          const document = new GameDocument(uri, recovered.document, workspace, fs, navigation, port, fire, browserSession, () => {
            if (openDocuments.get(recovered.document.identity.key)?.model === recovered.document) openDocuments.delete(recovered.document.identity.key);
            hostDocuments.delete(recovered.document);
          }, sourceTile ?? null, layout, curationPort, recovered.modelRevision);
          port.selectRefusedRevertBackup?.(uri, folder.key, independentJournalId, document);
          if (retainedPending !== null) {
            const matchingLegacyJournal = fallbackMatchesPath && Boolean(refusedFallback?.legacy || fallbackDecoded?.legacyJournal);
            document.noteRefusedRevertBackup(matchingLegacyJournal, recovered.modelRevision ?? undefined);
            if (journalRecoveryFailed && !recoveredFromJournal) {
              port.reportError?.(`The retained Revert recovery copy for ${resolved.path} could not be recovered and was kept. The workbench buffer was opened; review the retained recovery before saving over it.`);
            } else {
              if (port.forkRefusedRevertBackup === undefined) {
                try { await document.refreshRefusedRevertBackup(); }
                catch (error) { port.reportError?.(`The retained Revert recovery copy for ${resolved.path} could not be refreshed: ${error instanceof Error ? error.message : String(error)}. It remains available, but newer changes may not survive a restart.`); }
              }
            }
          } else if (fallbackMatchesPath) {
            await document.clearRefusedRevertBackup();
          } else if (refusedFallback !== undefined && !refusedFallback.legacy && !preserveUnreadableJournal && (fallbackDecodeError !== null || fallbackDecoded?.pending === null)) {
            try { await port.deleteRefusedRevertBackup?.(uri, folder.key); }
            catch (error) { port.reportError?.(`Could not remove the invalid Revert recovery copy for ${resolved.path}: ${error instanceof Error ? error.message : String(error)}`); }
          }
          hostDocuments.set(document.model, document);
          openDocuments.set(document.model.identity.key, document);
          if ((backupId === undefined || missingWorkbenchBackup) && recoveredFromJournal && retainedPending !== null) {
            const notifyDirty = () => port.markContentChanged?.(document);
            if (port.scheduleAfterCustomDocumentOpen === undefined) setTimeout(notifyDirty, 0);
            else port.scheduleAfterCustomDocumentOpen(document, notifyDirty);
          }
          return document;
        }
        if (backupId !== undefined) {
          if (workbenchError !== null && !fallbackMatchesPath) throw workbenchError;
          throw new Error(`${nameOf(uri)}: ${recoveryFailure instanceof Error ? recoveryFailure.message : "The custom editor backup could not be recovered."}`);
        }
        if (fallbackMatchesPath) {
          const message = `The retained Revert recovery copy for ${resolved.path} could not be recovered and was kept: ${recoveryFailure instanceof Error ? recoveryFailure.message : "The recovery envelope is invalid."}. Reopen the project to review recovery before reopening this file.`;
          port.reportError?.(message);
          throw new Error(message);
        } else if (refusedFallback !== undefined && !fallbackHasOtherOwner && !refusedFallback.legacy && !preserveUnreadableJournal) {
          try { await port.deleteRefusedRevertBackup?.(uri, folder.key); }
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
      } finally {
        openingDocuments.delete(openingKey);
      }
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
        // Keep the retained Revert recovery copy after Save As for the same safe-fallback reason as save() (#4767, #4777).
      });
    },
    async revertCustomDocument(document) {
      // Native Revert clears its dirty marker without awaiting this callback; refused curation must reassert the marker
      // with a content-change event (not a fabricated Undo entry) and report its reason through the host.
      if (await document.runReviewedRevertFromWorkbench()) return;
      const pendingCuration = document.curationPending();
      if (pendingCuration !== null) {
        const refuse = async (message: string): Promise<never> => {
          await document.restoreDirtyAfterRefusedNativeRevert(message);
          throw new Error(message);
        };
        const unsettled = await document.settleViews("query");
        if (unsettled !== null) await refuse(`Could not discard ${document.model.identity.path}: ${unsettled}. Nothing was reverted.`);
        let discarded: RevertOutcome;
        try {
          discarded = await document.runInsideDeliveredNativeRevert(
            () => document.discardCurationPending(pendingCuration.acceptedEditId),
          );
        } catch (error) {
          return await refuse(error instanceof Error ? error.message : String(error));
        }
        if (!discarded.ok) await refuse(discarded.reason === "failed" ? discarded.failure.message : "The curation buffer was not discarded.");
        await document.clearRefusedRevertBackup();
        const refresh = await document.settleViews("revert");
        if (refresh !== null) throw new Error(`The curation buffer was discarded, but its editor could not be refreshed: ${refresh}.`);
        return;
      }
      const unsettled = await document.settleViews("query");
      if (unsettled !== null) throw new Error(`Could not revert ${document.model.identity.path}: ${unsettled}. Nothing was reverted.`);
      const result = await document.revert("confirmed");
      if (!result.ok) throw new Error(result.reason === "failed" ? result.failure.message : "The document was not reverted.");
      await document.clearRefusedRevertBackup();
      // Only a revert that really reloaded the file discards what the author typed against the old version.
      await document.settleViews("revert");
    },
    async backupCustomDocument(document, destination) {
      // A hot-exit backup must not commit a half-typed field: autosave leaves the gesture alone (ADR 0022 D11.2).
      const unsettled = await document.settleViews("autosave");
      if (unsettled !== null) throw new Error(`Could not back up ${document.model.identity.path}: ${unsettled}. No backup was written.`);
      try { await document.refreshRefusedRevertBackup(); }
      catch (error) {
        port.reportError?.(`The retained Revert recovery copy for ${document.model.identity.path} could not be refreshed: ${error instanceof Error ? error.message : String(error)}. The workbench backup will still be written.`);
      }
      const id = await port.writeBackup(destination, encodeBackup(document.model, document.curationPending(), document.recoveryBackupRevision, document.recoveryJournalWasLegacy));
      document.rememberBackup(destination);
      return { id, delete: async () => { const wasCurrent = document.forgetBackup(destination); await document.backupsSettled(); await port.deleteBackup(destination); if (wasCurrent) document.backupWasDeleted(); } };
    },
    async returnFromLinkedVisit(uri) {
      const folder = port.folderOf(uri);
      if (folder === undefined) return { ok: false, message: "The active file is outside an open project." };
      return returnToOrigin(projectIn(folder, uri), folder);
    },
    forgetLinkedVisit(uri) {
      const folder = port.folderOf(uri);
      if (folder === undefined) return { message: "The active file is outside an open project." };
      const { visits } = projectIn(folder, uri);
      const forgotten = visits.end();
      if (forgotten !== null) return { message: `Return forgotten · ${forgotten.originPath}` };
      return { message: visits.getSnapshot().stack.length > 0 ? "Return in progress" : "No linked visit" };
    },
    workspaceFor,
    browserSessionFor(folder, mainPath) {
      return browserSessionFor(projectIn(folder, port.uriFor(folder, mainPath)), folder, mainPath);
    },
    openDocument(uri) {
      const folder = port.folderOf(uri);
      if (folder === undefined) return undefined;
      const root = folder.uri.path.replace(/\/$/, "");
      const prefix = uri.path.slice(0, root.length);
      if (createDocumentIdentity("", prefix).key !== createDocumentIdentity("", root).key
        || (uri.path.length > root.length && uri.path[root.length] !== "/")) return undefined;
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
