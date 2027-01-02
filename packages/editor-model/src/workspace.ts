import { foldPath, toSlashes } from "@tk-reawakened/core";
import { platformError, platformOk, type Disposable, type DocumentService, type FileSystemService, type PlatformError, type PlatformServices } from "@tk-reawakened/platform-services";
import { createDocumentIdentity, type DocumentIdentity } from "./identity.ts";
import { BinaryDocument, retireSavedDocumentUndo, type DocumentHistorySink, type DocumentSnapshot, type DocumentStorage, type HistoryResult, type OpenError, type RevertFailure, type RevertResult, type SaveFailure, type SaveResult } from "./binary-document.ts";
import { asTerrainSceneDocument, kindById, kindForPath, type AnyDocument } from "./kinds.ts";
import { createPendingEdits, type PendingEdits } from "./pending-edits.ts";
import { createDocumentHistoryStore, createMemoryHistoryStorage, sha256Hex, type DocumentHistoryOptions, type DocumentHistoryStore, type GroupRestoreReport, type HistoryPolicy, type HistoryReason, type HistoryRestorer } from "./document-history.ts";
import { createCheckpointGroups, type CheckpointEnvironment, type CheckpointGroup, type CheckpointGroups, type CheckpointTarget, type CheckpointUncovered } from "./checkpoint-groups.ts";
import { DEFAULT_HISTORY_POLICY } from "./history-policy.ts";
import { openHistoryPreview, type HistoryPreviewOpen } from "./history-support.ts";
import { connectTerrainSceneSave } from "./terrain-scene-save.ts";
import { createWorkspaceSceneInputCheck } from "./scene-input-state.ts";
import { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";

/**
 * The documents a host has open in one project, and the lifecycle around them that ADR 0022 D3 promises in every host:
 * one model per document identity (D1.2), undo and redo by `editId` (AD-19), save all with a result per document (D4.1),
 * close and revert that confirm a possible loss (D3.6), Save As to a new identity (D1.3, D3.4), and watching for changes
 * made by other programs where the host can (D3.5). It is DOM-free and framework-free, so the browser host and the
 * desktop host use it as their workbench; VS Code has its own workbench and uses only the parts its custom editor
 * provider needs (`open`, `release` and the watch).
 */

/**
 * Whether two snapshots of one document show the same revision: the same edits in force (an `editId` is never reused)
 * and the same waiting external change. Save progress (`saving`, `saveError`, `dirty`) is not part of a revision, so a
 * save of the same revision finishing in between does not count as a change.
 */
export function sameRevision(a: DocumentSnapshot, b: DocumentSnapshot): boolean {
  return a.edits.length === b.edits.length && a.edits.at(-1)?.editId === b.edits.at(-1)?.editId && a.conflict === b.conflict;
}

/** Where a project-relative path leads, spelled as the project stores it (ADR 0022 D1.2). */
export type PathResolution =
  /** `path` is the stored spelling of every part that exists, and the requested spelling of the rest. */
  | { readonly ok: true; readonly path: string; readonly exists: boolean }
  /** Two entries in one folder differ only in case, so the path names neither: the caller opens nothing. */
  | { readonly ok: false; readonly kind: "case-conflict"; readonly paths: readonly string[]; readonly message: string }
  | { readonly ok: false; readonly kind: "read"; readonly error: PlatformError };

/**
 * Find the spelling the project stores for `path`, comparing each part ASCII-folded (ADR 0022 D1.1). Two entries of one
 * folder that differ only in case are a conflict that names both, and are never opened as two documents (D1.2).
 */
export async function resolveDocumentPath(fs: Pick<FileSystemService, "list">, path: string): Promise<PathResolution> {
  const parts = toSlashes(path).split("/");
  let folder = "";
  for (let index = 0; index < parts.length; index += 1) {
    const listed = await fs.list(folder);
    const rest = parts.slice(index).join("/");
    if (!listed.ok) {
      if (listed.error.code === "not-found") return { ok: true, path: joinPath(folder, rest), exists: false };
      return { ok: false, kind: "read", error: listed.error };
    }
    const wanted = foldPath(parts[index]!);
    const matches = listed.value.filter((entry) => foldPath(entry.name) === wanted);
    if (matches.length > 1) {
      const paths = matches.map((entry) => joinPath(folder, entry.name)).sort();
      return {
        ok: false,
        kind: "case-conflict",
        paths,
        message: `${paths.join(" and ")} differ only in case, so the editor cannot tell which one ${path} means. Rename one of them.`,
      };
    }
    const match = matches[0];
    if (match === undefined) return { ok: true, path: joinPath(folder, rest), exists: false };
    folder = joinPath(folder, match.name);
  }
  return { ok: true, path: folder, exists: true };
}

export type WorkspaceOpenError =
  | OpenError
  | { readonly kind: "case-conflict"; readonly document: string; readonly paths: readonly string[]; readonly message: string }
  /** No registered kind claims the extension (ADR 0026 decision 1); nothing is read. */
  | { readonly kind: "unsupported"; readonly document: string; readonly message: string };

export type WorkspaceOpenResult =
  | { readonly ok: true; readonly document: AnyDocument }
  | { readonly ok: false; readonly error: WorkspaceOpenError };

/** One document's outcome in Save All: each document saves or fails on its own (D4.1). */
export interface SaveAllEntry {
  readonly document: string;
  readonly result: SaveResult;
}

export type CloseResult =
  | { readonly closed: true }
  | { readonly closed: false; readonly reason: "cancelled" }
  /** The user chose to save and the save failed: the document stays open with its work (D3.3). */
  | { readonly closed: false; readonly reason: "save-failed"; readonly failure: SaveFailure };

/** A view's ownership of a workspace document. Disposing a view alone never closes its document. */
export interface DocumentViewLease {
  close(): Promise<CloseResult>;
  dispose(): void;
}

export type RevertOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "cancelled" }
  | { readonly ok: false; readonly reason: "failed"; readonly failure: RevertFailure };

/** Why Save As did not finish; the source document is unchanged and nothing is reported as saved (D3.4). */
export interface SaveAsFailure {
  /** The destination, or the source when the destination was never chosen. */
  readonly document: string;
  readonly message: string;
}

export type SaveAsOutcome =
  | { readonly ok: true; readonly document: AnyDocument }
  | { readonly ok: false; readonly reason: "cancelled" }
  | { readonly ok: false; readonly reason: "failed"; readonly failure: SaveAsFailure };
type ReviewedCurationDocument = AnyDocument & {
  saveReviewed(groupId: string, reviewedDisk: { readonly bytes: Uint8Array | null }, editId: string, hasReceipt: () => boolean): Promise<{
    readonly saved: SaveResult;
    readonly retirement: { readonly beforeRevision: number; readonly afterRevision: number } | null;
  }>;
};
type ReviewedRevert = (expectedHead: string, acceptedBuffer: Uint8Array, priorUnreceiptedBuffer: Uint8Array | null, isCurrent: () => boolean) => Promise<RevertResult>;
export interface CurationPendingState {
  readonly path: string;
  readonly groupId: string;
  readonly acceptedEditId: string;
  readonly acceptedRevision: number;
  readonly acceptedBuffer: Uint8Array;
  readonly priorUnreceiptedBuffer: Uint8Array | null;
  readonly reviewedDisk: Uint8Array | null;
  readonly authorityExactAtBackup: boolean;
}

export interface DocumentWorkspace {
  /** The `document` service to give this host's views: every accepted edit it hears of is undone by its `editId` (AD-19). */
  readonly document: DocumentService;
  /** Open the document at `path`, or return the open one whose identity it folds to (D1.2). */
  open(path: string): Promise<WorkspaceOpenResult>;
  /**
   * Make a document created outside `open` (a recovered backup) the one model of its identity. `false`, and nothing
   * registered, when another model already holds that identity (D1.2).
   */
  adopt(document: AnyDocument, pending: CurationPendingState | null): boolean;
  /** The open documents, in the order they were opened. */
  documents(): readonly AnyDocument[];
  /** The paths still being read by `open`: each becomes an open document unless its read fails. */
  opening(): readonly string[];
  /**
   * What the views of `document` have submitted but not yet received results for (#2613). Views register their in-flight
   * work here; Save All, close, revert and Save As wait for those requests before acting on the whole document.
   */
  pendingEdits(document: AnyDocument): PendingEdits;
  /** Whether a Save As workflow for this source document is still in progress, including its destination write. */
  hasPendingSaveAs(document: AnyDocument): boolean;
  /** Undo the latest edit this host heard of that is still in force, by its `editId`. */
  undo(document: AnyDocument): HistoryResult;
  /** Redo the latest undone edit, by its `editId`. */
  redo(document: AnyDocument): HistoryResult;
  /** Per-document history entries; checkpoint groups use the shared canonical checkpoint service below. */
  readonly history: DocumentHistoryStore;
  /** The single canonical per-project group store used by wizards, recovery views, and named checkpoints. */
  readonly checkpoints: CheckpointGroups;
  /** The storage every document of this workspace is opened with; it carries the history sink, so a host that makes a document itself (a recovered backup) must use it. */
  readonly storage: DocumentStorage;
  /** Accepted curation buffers whose save failed; ordinary save is blocked until fresh review or safe discard. */
  curationPending(path: string): CurationPendingState | null;
  /** Discard only the exact failed curation revision, and only when no later edit or Undo changed its head. */
  discardCurationPending(path: string, acceptedEditId: string, isReceivingCurrent?: (() => boolean) | null): Promise<RevertOutcome>;
  /** Restore one saved timeline entry as an accepted edit and a canonical before-restore group. */
  restoreHistoryEntry(entryId: string): Promise<GroupRestoreReport>;
  /** Restore one canonical checkpoint group, reporting every member independently. */
  restoreHistoryGroup(groupId: string, options?: { readonly only?: readonly string[]; readonly deleteUncertain?: readonly string[] }): Promise<GroupRestoreReport>;
  /** Create one named snapshot of covered project files; uncovered files are listed on that same group. */
  createNamedCheckpoint(name: string): Promise<CheckpointGroup>;
  /** A read-only document over saved bytes, for a view of the same editor to show (D12.10 item 13). It never edits, saves or reads the project. */
  openHistoryPreview(path: string, bytes: Uint8Array, description: string): HistoryPreviewOpen;
  /** Save every dirty document, one after another, and report each (D4.1: there is no all-or-nothing save). */
  saveAll(reason?: HistoryReason): Promise<readonly SaveAllEntry[]>;
  /** Close a document with no attached views, asking before losing work; attached views close through their leases. */
  close(document: AnyDocument): Promise<CloseResult>;
  /** Track a mounted view; close its lease to close that view without releasing models used by other views. */
  attachView(document: AnyDocument): DocumentViewLease;
  /** Forget a document without asking: the host has already asked (VS Code's workbench), or nothing can be lost. */
  release(document: AnyDocument, hostWorkflow?: PromiseLike<void>): void;
  /** Go back to the file on disk, asking first when that discards unsaved work (D3.6). */
  revert(document: AnyDocument, confirmation?: "ask" | "confirmed"): Promise<RevertOutcome>;
  /** Save a copy under a new name chosen through `dialogs`, open it as a new identity, and close the source (D1.3, D3.4). */
  saveAs(document: AnyDocument): Promise<SaveAsOutcome>;
  /** Copy to an already confirmed destination while enforcing the same source guard as workspace Save As. */
  saveCopy(document: AnyDocument, target: DocumentIdentity): Promise<SaveResult>;
  /** Stop watching and forget every document. */
  dispose(): void;
}

export interface ExternalHistoryDocument {
  readonly bytes: Uint8Array;
  readonly dirty: boolean;
}

export interface ExternalHistoryAdapter {
  current(path: string): Promise<ExternalHistoryDocument | null>;
  /** Return null when the path has no open host-owned document. */
  apply(path: string, bytes: Uint8Array | null, expected: Uint8Array | null, groupId: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string } | null>;
}

export interface WorkspaceOptions {
  /** The project handle every identity in this workspace is bound to (ADR 0022 D1.1). */
  readonly projectId: string;
  readonly services: Pick<PlatformServices, "fs" | "dialogs" | "capabilities">;
  /** The retention settings in force (D12.8), read at each save and merge. Defaults to the recorded defaults. */
  readonly historyPolicy?: () => HistoryPolicy;
  /** A host's own durable storage for history when the project folder cannot hold it (D12.10 item 8). */
  readonly historyStorage?: { readonly fs: DocumentHistoryOptions["storage"]; readonly description: string };
  /** Settle host-owned views before a shared History restore reads or changes an open document. */
  readonly settleOpenDocument?: (document: AnyDocument) => Promise<boolean>;
  /** An accepted structural edit dirties the host without creating a workbench Undo entry. */
  readonly markCurationAccepted?: (document: AnyDocument) => void;
  /** Route an accepted History restore through the host's undo and save lifecycle. */
  readonly restoreOpenDocument?: (document: AnyDocument, editId: string, groupId: string, saveReviewed: (() => Promise<SaveResult>) | null) => Promise<SaveResult>;
  /** Refuse curation replacement when the exact native adapter has preexisting Undo/Redo entries. */
  readonly validateCurationOpenDocument?: (document: AnyDocument) => string | null;
  /** Route pending curation discard through a native receiving Revert, if this host owns that lifecycle. */
  readonly discardCurationPending?: (
    document: AnyDocument, revertReviewed: () => Promise<RevertOutcome>,
  ) => Promise<RevertOutcome>;
  /** Keep ordinary host-owned text editors authoritative during History and wizard restores. */
  readonly externalHistory?: ExternalHistoryAdapter;
  /** Refuse ordered checkpoint writes to custom tabs the Toolkit workspace does not own. */
  readonly isExternalCustomEditorOpen?: (path: string) => boolean;
  /** Host-owned recovery that must be durable before a saved document is replaced. */
  readonly beforeDocumentWrite?: (path: string, previous: Uint8Array, reason: HistoryReason, groupId?: string | null) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
  /** Recover creation-only groups using fresh project authority, including after a host restart. */
  readonly revalidateCheckpointCreation?: NonNullable<CheckpointEnvironment["revalidateCreation"]>;
}

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.byteLength !== b.byteLength) return false;
  for (let index = 0; index < a.byteLength; index += 1) if (a[index] !== b[index]) return false;
  return true;
}
/** Native pixel edits have no serializable representation until pixel-aware persistence is implemented. */
function pixelSaveRefusal(document: AnyDocument): string | null {
  const snapshot = document.getSnapshot();
  if (!("pixelSaveBlocked" in snapshot)) return null;
  const blocked = snapshot.pixelSaveBlocked;
  return typeof blocked === "string" && blocked.length > 0 ? blocked : null;
}

function pixelSaveRefusalMessage(document: AnyDocument): string | null {
  const refusal = pixelSaveRefusal(document);
  return refusal === null ? null : `${document.identity.path} has unsaved native pixel edits and cannot be replaced: ${refusal}`;
}

/** A Save As of a document whose kind is no longer registered cannot be reopened. */
type ReopenFailure = { readonly ok: false; readonly error: { readonly document: string; readonly error: { readonly message: string } } };
const UNKNOWN_KIND: ReopenFailure = { ok: false, error: { document: "", error: { message: "its kind is not registered" } } };

interface HostHistory {
  readonly undo: string[];
  readonly redo: string[];
}

/** Where this workspace keeps history and under which rules (ADR 0022 D12.10 item 8). */
function historyOptions(options: WorkspaceOptions): DocumentHistoryOptions {
  const { fs, capabilities } = options.services;
  const base = { project: fs, policy: options.historyPolicy ?? (() => DEFAULT_HISTORY_POLICY), coveredType: (path: string) =>
    kindForPath(path) !== null || /(^|\/)bitmap\/\.tkr-generated\/.*\.png$/i.test(path) || /\.tile-[a-f0-9]{64}\.tan$/i.test(path) };
  if (options.historyStorage !== undefined) return { ...base, storage: options.historyStorage.fs, location: { kind: "host-storage", description: options.historyStorage.description } };
  if (capabilities.has("folderWrite")) return { ...base, storage: fs, location: { kind: "project-folder", description: "Kept in the project's .tkr-history folder, so it travels with the project." } };
  return { ...base, storage: createMemoryHistoryStorage(), location: { kind: "session-memory", description: "History for this session copy is kept only in this page and is lost when the page closes or the browser clears it." } };
}

/** Make the workspace of one project. */
export function createDocumentWorkspace(options: WorkspaceOptions): DocumentWorkspace {
  const { projectId, services } = options;
  const { fs, dialogs } = services;
  const historyConfiguration = historyOptions(options);
  const historyStore = createDocumentHistoryStore(historyConfiguration);
  const pendingCuration = new Map<string, { readonly state: CurationPendingState; readonly document: AnyDocument }>();
  const sink: DocumentHistorySink = {
    async keepBeforeWrite(path, previous, reason, groupId) {
      if (previous === null) return { ok: true };
      try {
        const captured = await options.beforeDocumentWrite?.(path, previous, reason, groupId);
        if (captured !== undefined && !captured.ok) throw new Error(captured.message);
        await historyStore.keep(path, previous, reason);
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        historyStore.reportProblem(path, message);
        return { ok: false, message };
      }
    },
    async recorded(path, bytes, reason, groupId) {
      try { await historyStore.recordSave(path, bytes, reason, groupId); historyStore.clearProblems(path); return { ok: true }; }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        historyStore.reportProblem(path, `${path} was saved, but its history could not be recorded: ${message}`);
        return { ok: false, message };
      }
    },
  };
  const curationSaveAuthority = new Map<string, {
    readonly document: AnyDocument;
    readonly acceptedEditId: string;
    readonly revision: number;
    readonly bytes: Uint8Array;
    readonly validateBeforeWrite: () => Promise<string | null>;
    readonly reviewedDisk: Uint8Array | null;
    readonly isCurrent: () => boolean;
    used: boolean;
    written: boolean;
  }>();
  const documentStorage: DocumentStorage = {
    readProject: fs.readProject.bind(fs),
    async writeProject(targetProject, path, bytes, expected) {
      const key = createDocumentIdentity(projectId, path).key;
      const pending = targetProject === projectId ? pendingCuration.get(key) : undefined;
      if (pending !== undefined) {
        const authority = curationSaveAuthority.get(key);
        const isExactSave = (): boolean => authority !== undefined && !authority.used
          && pendingCuration.get(key) === pending
          && authority.isCurrent()
          && authority.document === pending.document
          && authority.acceptedEditId === pending.state.acceptedEditId
          && pending.state.acceptedRevision === authority.revision
          && documents.get(key) === pending.document
          && authority.document.editRevision === authority.revision
          && sameBytes(bytes, authority.bytes);
        if (authority === undefined || !isExactSave()) {
          return platformError("io-error", `${path} contains an accepted but unsaved curation replacement; request fresh curation review or explicitly discard that exact revision before saving.`);
        }
        let invalid: string | null;
        try {
          invalid = await authority.validateBeforeWrite();
        } catch (error) {
          invalid = error instanceof Error ? error.message : String(error);
        }
        if (invalid !== null) return platformError("io-error", invalid);
        const persisted = await fs.readProject(targetProject, path);
        if (!persisted.ok && persisted.error.code !== "not-found") return persisted;
        if (!sameBytes(persisted.ok ? persisted.value : null, authority.reviewedDisk)) {
          return platformError("io-error", `${path} no longer matches its reviewed persisted Before.`);
        }
        let boundaryInvalid: string | null;
        try {
          boundaryInvalid = await authority.validateBeforeWrite();
        } catch (error) {
          boundaryInvalid = error instanceof Error ? error.message : String(error);
        }
        if (boundaryInvalid !== null) return platformError("io-error", boundaryInvalid);
        if (!isExactSave()) return platformError("io-error", `${path} changed while its curation save was being validated.`);
        authority.used = true;
        try {
          const written = await fs.writeProject(targetProject, path, bytes, expected);
          authority.written = written.ok;
          return written;
        } finally {
          if (curationSaveAuthority.get(key) === authority) curationSaveAuthority.delete(key);
        }
      }
      return fs.writeProject(targetProject, path, bytes, expected);
    },
    history: sink,
  };
  const copyRefusal = (document: AnyDocument): string | null => pendingCuration.get(document.identity.key)?.document === document
    ? "This accepted curation replacement needs fresh curation review or explicit discard before saving or copying it."
    : pixelSaveRefusalMessage(document);
  const saveCopy = (document: AnyDocument, target: DocumentIdentity): Promise<SaveResult> => {
    const refused = copyRefusal(document);
    if (refused !== null) return Promise.resolve({ ok: false, failure: { document: document.identity.path, kind: "write", code: null, message: refused } });
    // Save As can await destination history before actual I/O. Never write around a pending source that appeared then.
    return document.saveAs({
      ...documentStorage,
      writeProject(project, path, bytes, expected) {
        const latestRefusal = copyRefusal(document);
        return latestRefusal === null ? documentStorage.writeProject(project, path, bytes, expected) : Promise.resolve(platformError("io-error", latestRefusal));
      },
    }, target);
  };
  const documents = new Map<string, AnyDocument>();
  // A scene build writes its outputs itself, so open documents at those paths are checked here and do not wait for a
  // watch the host may not have: a clean one reloads, and one with unsaved work keeps it as a conflict (D3.5, #3773).
  const checkOpenOutputs = async (paths: readonly string[]): Promise<void> => {
    const written = new Set(paths.map(foldPath));
    const open = [...documents.values()].filter((document) => written.has(foldPath(document.identity.path)));
    await Promise.all(open.map((document) => document.checkExternal()));
  };
  const register = (document: AnyDocument): void => {
    if (document.kind === "terrain-scene") connectTerrainSceneSave(asTerrainSceneDocument(document), fs, historyStore, projectId,
      createWorkspaceSceneInputCheck({ documents: () => [...documents.values()], pendingEdits: pendingEditsOf }, document.identity.path),
      checkOpenOutputs);
    documents.set(document.identity.key, document);
  };
  const opening = new Map<string, { readonly path: string; readonly reading: Promise<WorkspaceOpenResult> }>();
  const savingAs = new Map<string, Promise<void>>();
  const histories = new Map<string, HostHistory>();
  const views = new Map<AnyDocument, Set<DocumentViewLease>>();
  const pendingByDocument = new Map<AnyDocument, PendingEdits>();
  const pendingSaveAsByDocument = new Map<AnyDocument, number>();
  const releaseAfterSaveAsByDocument = new Map<AnyDocument, DocumentSnapshot>();
  const releaseAfterWriteByDocument = new Map<AnyDocument, {
    unsubscribe: () => void;
    readonly hostWorkflows: Set<PromiseLike<void>>;
  }>();
  let watch: Promise<Disposable | null> | null = null;
  let disposed = false;

  const pendingEditsOf = (document: AnyDocument): PendingEdits => {
    let edits = pendingByDocument.get(document);
    if (edits === undefined) {
      edits = createPendingEdits();
      pendingByDocument.set(document, edits);
    }
    return edits;
  };

  const historyOf = (key: string): HostHistory => {
    let history = histories.get(key);
    if (history === undefined) {
      history = { undo: [], redo: [] };
      histories.set(key, history);
    }
    return history;
  };
  const rememberCurationFailure = (document: AnyDocument, groupId: string, acceptedEditId: string, reviewedDisk: Uint8Array | null): void => {
    const previous = pendingCuration.get(document.identity.key)?.state;
    const currentFailedWrite = document instanceof BinaryDocument ? document.unreceiptedWriteBuffer() : null;
    const previousPrior = previous?.priorUnreceiptedBuffer ?? null;
    const previousAccepted = previous?.acceptedBuffer ?? null;
    const priorUnreceiptedBuffer = reviewedDisk !== null && previousPrior !== null && sameBytes(previousPrior, reviewedDisk)
      ? previousPrior.slice()
      : reviewedDisk !== null && previousAccepted !== null && sameBytes(previousAccepted, reviewedDisk)
        ? reviewedDisk.slice()
        : reviewedDisk !== null && currentFailedWrite !== null && sameBytes(currentFailedWrite, reviewedDisk)
          ? currentFailedWrite
          : currentFailedWrite ?? previousPrior?.slice() ?? previousAccepted?.slice() ?? null;
    pendingCuration.set(document.identity.key, {
      document,
      state: {
        path: document.identity.path,
        groupId,
        acceptedEditId,
        acceptedRevision: document.editRevision,
        acceptedBuffer: document.serialize(),
        priorUnreceiptedBuffer,
        reviewedDisk: reviewedDisk?.slice() ?? null,
        authorityExactAtBackup: true,
      },
    });
  };

  // Only a host that declares `fileWatch` is asked to watch; the others detect a change when they save (D3.5, D11.3).
  const startWatching = (): void => {
    if (watch !== null || !services.capabilities.has("fileWatch")) return;
    watch = fs.watch("", (change) => {
      const changed = foldPath(change.path);
      for (const document of documents.values()) {
        // A folder's own event (renamed, deleted) concerns every document in it; `""` is a change the host cannot name.
        const own = foldPath(document.identity.path);
        if (changed === "" || own === changed || own.startsWith(`${changed}/`)) void document.checkExternal();
      }
    }).then((result) => {
      if (!result.ok) return null;
      if (disposed) {
        result.value.dispose();
        return null;
      }
      return result.value;
    });
  };

  const open = async (path: string): Promise<WorkspaceOpenResult> => {
    const resolved = await resolveDocumentPath(fs, path);
    if (!resolved.ok) {
      if (resolved.kind === "case-conflict") {
        return { ok: false, error: { kind: "case-conflict", document: path, paths: resolved.paths, message: resolved.message } };
      }
      return { ok: false, error: { kind: "read", document: path, error: resolved.error } };
    }
    const identity = createDocumentIdentity(projectId, resolved.path);
    const copyInProgress = savingAs.get(identity.key);
    if (copyInProgress !== undefined) {
      await copyInProgress;
      return open(path);
    }
    const existing = documents.get(identity.key);
    if (existing !== undefined) return { ok: true, document: existing };
    // Two opens of one document at once share one read and one model.
    const pending = opening.get(identity.key);
    if (pending !== undefined) return pending.reading;
    const kind = kindForPath(identity.path);
    if (kind === null) {
      return { ok: false, error: { kind: "unsupported", document: identity.path, message: `${identity.path} is not a file type the editor opens.` } };
    }
    const readAndRegister = () => kind.open(documentStorage, identity).then((opened): WorkspaceOpenResult => {
      opening.delete(identity.key);
      if (!opened.ok || disposed) return opened;
      register(opened.document);
      startWatching();
      return opened;
    }, (error: unknown) => {
      // A read that throws must not leave the file listed as opening for good.
      opening.delete(identity.key);
      throw error;
    });
    // A tile destination write and its editor cannot both claim the same saved baseline.
    const reading = kind.id === "tileset" ? withTilesetProjectWriteLock(projectId, readAndRegister) : readAndRegister();
    opening.set(identity.key, { path: identity.path, reading });
    return reading;
  };

  const releaseDocument = (document: AnyDocument): void => {
    const key = document.identity.key;
    if (documents.get(key) !== document) return;
    documents.delete(key);
    histories.delete(key);
    const pendingCurationEntry = pendingCuration.get(key);
    if (pendingCurationEntry?.document === document) pendingCuration.delete(key);
    pendingByDocument.delete(document);
    releaseAfterWriteByDocument.get(document)?.unsubscribe();
    releaseAfterWriteByDocument.delete(document);
  };

  const releaseWhenWritesSettle = (document: AnyDocument): void => {
    const deferred = releaseAfterWriteByDocument.get(document);
    if (deferred === undefined
      || deferred.hostWorkflows.size > 0
      || pendingSaveAsByDocument.has(document)
      || document.getSnapshot().saving) return;
    releaseDocument(document);
  };

  const deferReleaseUntilWritesSettle = (document: AnyDocument, hostWorkflow?: PromiseLike<void>): void => {
    let deferred = releaseAfterWriteByDocument.get(document);
    if (deferred === undefined) {
      deferred = { unsubscribe: () => {}, hostWorkflows: new Set() };
      releaseAfterWriteByDocument.set(document, deferred);
      deferred.unsubscribe = document.subscribe(() => releaseWhenWritesSettle(document));
    }
    if (hostWorkflow !== undefined && !deferred.hostWorkflows.has(hostWorkflow)) {
      deferred.hostWorkflows.add(hostWorkflow);
      const settled = (): void => {
        deferred!.hostWorkflows.delete(hostWorkflow);
        releaseWhenWritesSettle(document);
      };
      void Promise.resolve(hostWorkflow).then(settled, settled);
    }
    releaseWhenWritesSettle(document);
  };

  const release = (document: AnyDocument, hostWorkflow?: PromiseLike<void>): void => {
    // Native hosts may have a wider save workflow than the model's `saving` snapshot (e.g. VS Code's
    // repeated workbench writes). Keep the registration until both that workflow and workspace writes settle.
    if (hostWorkflow !== undefined || pendingSaveAsByDocument.has(document) || document.getSnapshot().saving) {
      deferReleaseUntilWritesSettle(document, hostWorkflow);
      return;
    }
    releaseDocument(document);
  };

  const closeDocument = async (document: AnyDocument, view?: DocumentViewLease): Promise<CloseResult> => {
    if (pendingSaveAsByDocument.has(document) || document.getSnapshot().saving) return { closed: false, reason: "cancelled" };
    const attached = views.get(document);
    if (view !== undefined && !attached?.has(view)) return { closed: true };
    if (view !== undefined && attached !== undefined && attached.size > 1) {
      attached.delete(view);
      return { closed: true };
    }
    // A document-level close cannot invalidate a model still owned by views.
    if (view === undefined && attached !== undefined && attached.size > 0) return { closed: false, reason: "cancelled" };
    // Complete every submitted request before deciding whether this document is dirty and what to ask about. This only
    // hands accepted edits over (`query`): a field the file cannot store must not stop the question, because Don't Save
    // is a valid answer to it. A settlement that could not complete closes nothing.
    const settled = await pendingEditsOf(document).settle("query");
    if (!settled.ok) return { closed: false, reason: "save-failed", failure: { document: document.identity.path, kind: "format", code: null, message: settled.message } };
    const snapshot = document.getSnapshot();
    // Text a field holds and the document does not is unsaved work too: closing asks about it, so "Don't Save" is always
    // an answer and a field the file cannot store never makes the close fail before the question.
    if (documents.get(document.identity.key) === document && (snapshot.dirty || snapshot.conflict !== null || pendingEditsOf(document).holdsDraft() || pixelSaveRefusal(document) !== null)) {
      const path = document.identity.path;
      const answer = await dialogs.ask({
        message: `Save the changes to ${path} before closing it?`,
        detail: "If you close it without saving, the changes are lost.",
        choices: [
          { id: "save", label: "Save" },
          { id: "discard", label: "Don't Save" },
          { id: "cancel", label: "Cancel" },
        ],
        cancel: "cancel",
      });
      if (answer === "cancel") return { closed: false, reason: "cancelled" };
      if (answer === "save") {
        // An edit accepted while the question was open is saved with the rest. Closing with Save is explicit: a field the
        // file cannot store keeps the document open with its reason instead of being closed over.
        const settled = await pendingEditsOf(document).settle("explicit");
        if (!settled.ok) return { closed: false, reason: "save-failed", failure: { document: path, kind: "format", code: null, message: settled.message } };
        const saved = await document.save();
        if (!saved.ok) return { closed: false, reason: "save-failed", failure: saved.failure };
        const current = document.getSnapshot();
        // Text typed into a field while the save was writing is neither saved nor asked about: closing now would drop it.
        if (current.dirty || current.conflict !== null || pendingEditsOf(document).holdsDraft()) return { closed: false, reason: "cancelled" };
      }
    }
    // Another view may have opened while a dialog or save was pending.
    if (pendingSaveAsByDocument.has(document) || document.getSnapshot().saving) return { closed: false, reason: "cancelled" };
    const currentViews = views.get(document);
    if (view !== undefined) currentViews?.delete(view);
    if (currentViews !== undefined && currentViews.size > 0) {
      return view === undefined ? { closed: false, reason: "cancelled" } : { closed: true };
    }
    release(document);
    return { closed: true };
  };
  /** The restorer the history store drives: open documents take a restore as an accepted edit, other files are written. */
  const restorer = (): HistoryRestorer => ({
    async current(path) {
      const open = documents.get(createDocumentIdentity(projectId, path).key);
      if (open !== undefined && open.getSnapshot().readOnly === null) {
        const refusal = pixelSaveRefusalMessage(open);
        if (refusal !== null) return { ok: false, message: refusal };
        if (options.settleOpenDocument !== undefined && !await options.settleOpenDocument(open)) return { ok: false, message: "The host could not settle the open editor's accepted edits; nothing was restored." };
        await pendingEditsOf(open).settle();
        const lateRefusal = pixelSaveRefusalMessage(open);
        if (lateRefusal !== null) return { ok: false, message: lateRefusal };
        return { ok: true, bytes: open.serialize(), unsaved: open.getSnapshot().dirty };
      }
      const external = await options.externalHistory?.current(path);
      if (external !== null && external !== undefined) return { ok: true, bytes: external.bytes.slice(), unsaved: external.dirty };
      const read = await fs.readProject(projectId, path);
      if (read.ok) return { ok: true, bytes: read.value, unsaved: false };
      return read.error.code === "not-found" ? { ok: true, bytes: null, unsaved: false } : { ok: false, message: read.error.message };
    },
    async apply(path, bytes, context) {
      const isCurrent = (): boolean => context.isCurrent === null || context.isCurrent();
      const projectChanged = (): { readonly ok: false; readonly message: string } =>
        ({ ok: false, message: "The selected project changed; no further files were written." });
      if (!isCurrent()) return projectChanged();
      const open = documents.get(createDocumentIdentity(projectId, path).key);
      const changed = (): { readonly ok: false; readonly message: string } => ({ ok: false, message: `${path} changed after the restore started, so it was not restored. Choose the version again.` });
      if (open !== undefined) {
        if (bytes === null) return { ok: false, message: `${path} is open. Close it, then retry the restore to remove it.` };
        if (options.settleOpenDocument !== undefined && !await options.settleOpenDocument(open)) return { ok: false, message: "The host could not settle the open editor's accepted edits; nothing was restored." };
        if (!isCurrent()) return projectChanged();
        await pendingEditsOf(open).settle();
        if (!isCurrent()) return projectChanged();
        const pixelRefusal = pixelSaveRefusalMessage(open);
        if (pixelRefusal !== null) return { ok: false, message: pixelRefusal };
        const reviewedDisk = context.reviewedDisk;
        const curationDocument = reviewedDisk !== null
          && typeof (open as AnyDocument & { readonly saveReviewed?: unknown }).saveReviewed === "function"
          ? open as ReviewedCurationDocument
          : null;
        if (reviewedDisk !== null && curationDocument === null) {
          return { ok: false, message: `${path} is open in an editor that cannot safely reset structural Undo; close it before curation publication.` };
        }
        if (!sameBytes(open.serialize(), context.expected)) {
          return context.discardHistory === true && open.getSnapshot().dirty
            ? { ok: false, message: `${path} has unsaved changes outside the exact reviewed curation version; preserve them and review again before recovery.` }
            : changed();
        }
        if (context.discardHistory === true && reviewedDisk === null && open.getSnapshot().dirty) {
          return { ok: false, message: `${path} has unsaved changes; save or discard them before ordered checkpoint recovery.` };
        }
        const beforeSnapshot = open.getSnapshot();
        const beforeRevision = open.editRevision;
        const beforeEditId = beforeSnapshot.edits.at(-1)?.editId ?? null;
        const edits = historyOf(open.identity.key);
        const priorIds = context.discardHistory === true ? new Set([...edits.undo, ...edits.redo]) : null;
        if (context.discardHistory === true && reviewedDisk !== null) {
          const refusal = options.validateCurationOpenDocument?.(open) ?? null;
          if (refusal !== null) return { ok: false, message: refusal };
        }
        const applied = open.restoreVersion(bytes);
        if (!applied.ok) return { ok: false, message: applied.rejection.message };
        if (reviewedDisk !== null) {
          rememberCurationFailure(open, context.groupId, applied.editId, reviewedDisk.bytes);
          options.markCurationAccepted?.(open);
          const acceptedHead = open.getSnapshot().edits.at(-1)?.editId ?? null;
          if (open.editRevision !== beforeRevision + 1 || acceptedHead !== applied.editId) {
            return { ok: false, message: `${path} changed during accepted curation replacement; review the current version before saving.` };
          }
          await context.onAccepted?.({
            instance: open,
            beforeRevision,
            acceptedRevision: open.editRevision,
            beforeEditId,
            acceptedEditId: applied.editId,
          });
        }
        if (priorIds !== null) {
          if (!isCurrent()) return projectChanged();
          if (reviewedDisk !== null && curationDocument !== null) {
            const acceptedHead = open.getSnapshot().edits.at(-1)?.editId ?? null;
            if (open.editRevision !== beforeRevision + 1 || acceptedHead !== applied.editId) {
              return { ok: false, message: `${path} changed after curation acceptance; newer edits are retained and need fresh review.` };
            }
            if (context.validateBeforeWrite === null) {
              return { ok: false, message: `${path} has no current curation write validation; nothing was saved.` };
            }
            if (open.getSnapshot().saving) {
              return { ok: false, message: `${path} already has a save in progress; retry curation after it settles.` };
            }
            const key = open.identity.key;
            const authority = {
              document: open,
              acceptedEditId: applied.editId,
              revision: open.editRevision,
              bytes: open.serialize(),
              reviewedDisk: reviewedDisk.bytes,
              isCurrent,
              validateBeforeWrite: async (): Promise<string | null> => {
                const invalid = await context.validateBeforeWrite!();
                return invalid ?? (isCurrent() ? null : "The reviewed curation authority changed before the save.");
              },
              used: false,
              written: false,
            };
            if (!sameBytes(authority.bytes, bytes)) return { ok: false, message: `${path} no longer matches its accepted curation bytes; review it again.` };
            curationSaveAuthority.set(key, authority);
            const outcome: { retirement: { readonly beforeRevision: number; readonly afterRevision: number } | null } = { retirement: null };
            const saveReviewed = async (): Promise<SaveResult> => {
              if (curationSaveAuthority.get(key) !== authority || open.editRevision !== authority.revision
                || open.getSnapshot().saving || !isCurrent()) {
                return { ok: false, failure: { document: path, kind: "write", code: null, message: "The reviewed curation save is no longer current." } };
              }
              const result = await curationDocument.saveReviewed(context.groupId, reviewedDisk, applied.editId, () => authority.written);
              outcome.retirement = result.retirement;
              return result.saved;
            };
            let saved: SaveResult;
            try {
              saved = options.restoreOpenDocument === undefined
                ? await saveReviewed()
                : await options.restoreOpenDocument(open, applied.editId, context.groupId, saveReviewed);
            } catch (error) {
              saved = { ok: false, failure: { document: path, kind: "write", code: null, message: error instanceof Error ? error.message : String(error) } };
            } finally {
              if (curationSaveAuthority.get(key) === authority) curationSaveAuthority.delete(key);
            }
            if (!authority.written) {
              const reason = saved.ok ? "the reviewed storage write was never received." : saved.failure.message;
              return { ok: false, message: `The restored version of ${path} is applied in the editor but could not be saved: ${reason}` };
            }
            // The actual write is receipted even when newer edits prevent the workbench from reporting a clean save.
            const pending = pendingCuration.get(key);
            if (pending?.document === open && pending.state.acceptedEditId === applied.editId) pendingCuration.delete(key);
            const retired = outcome.retirement;
            if (retired === null) {
              historyStore.reportProblem(path, `${path} was saved, but the saved Undo prefix was no longer available to retire.`);
              return { ok: true };
            }
            // A newer edit is never adopted into the review's authority for later targets.
            if (retired.beforeRevision === authority.revision && retired.afterRevision === retired.beforeRevision + 1) {
              try {
                await context.onAccepted?.({
                  instance: open,
                  beforeRevision: retired.beforeRevision,
                  acceptedRevision: retired.afterRevision,
                  beforeEditId: applied.editId,
                  acceptedEditId: applied.editId,
                });
              } catch (error) {
                historyStore.reportProblem(path, `${path} was saved, but its review is no longer current: ${error instanceof Error ? error.message : String(error)}`);
              }
            }
            for (const stack of [edits.undo, edits.redo]) {
              let kept = 0;
              for (const id of stack) if (!priorIds.has(id)) stack[kept++] = id;
              stack.length = kept;
            }
            return { ok: true };
          }
          const saved = await open.save("manual", { groupId: context.groupId });
          if (!saved.ok) return { ok: false, message: `The restored version of ${path} is applied in the editor but could not be saved: ${saved.failure.message}` };
          if (!retireSavedDocumentUndo(open, applied.editId)) {
            return { ok: false, message: `${path} was saved, but its Undo baseline changed. Review the checkpoint before retrying.` };
          }
          for (const stack of [edits.undo, edits.redo]) {
            let kept = 0;
            for (const id of stack) if (!priorIds.has(id)) stack[kept++] = id;
            stack.length = kept;
          }
          return { ok: true };
        }
        edits.undo.push(applied.editId);
        edits.redo.length = 0;
        if (!isCurrent()) return projectChanged();
        const saved = options.restoreOpenDocument === undefined
          ? await open.save("manual", { groupId: context.groupId })
          : await options.restoreOpenDocument(open, applied.editId, context.groupId, null);
        return saved.ok ? { ok: true } : { ok: false, message: `The restored version of ${path} is applied in the editor but could not be saved: ${saved.failure.message}` };
      }
      if (context.discardHistory !== true && context.isCurrent === null) {
        if (context.validateBeforeWrite !== null) {
          const external = await options.externalHistory?.current(path);
          if (!isCurrent()) return projectChanged();
          if (external !== null && external !== undefined) {
            return { ok: false, message: `${path} is open in an editor this workspace cannot safely publish to; close it before curation publication.` };
          }
        } else {
          const external = await options.externalHistory?.apply(path, bytes, context.expected, context.groupId);
          if (external !== null && external !== undefined) return external;
        }
      }
      const onDisk = await fs.readProject(projectId, path);
      if (!isCurrent()) return projectChanged();
      const actual = onDisk.ok ? onDisk.value : onDisk.error.code === "not-found" ? null : undefined;
      if (actual === undefined) return { ok: false, message: `Could not check ${path} before restoring it: ${onDisk.ok ? "" : onDisk.error.message}` };
      const externalOpened = await options.externalHistory?.current(path);
      if (!isCurrent()) return projectChanged();
      if (documents.get(createDocumentIdentity(projectId, path).key) !== undefined
        || externalOpened !== null && externalOpened !== undefined
        || context.discardHistory === true && options.isExternalCustomEditorOpen?.(path) === true) {
        return { ok: false, message: `${path} was opened while the restore was checking it, so it was not restored. Choose the version again.` };
      }
      if (!sameBytes(actual, context.expected)) return changed();
      if (bytes === null) {
        if (!isCurrent()) return projectChanged();
        context.onTargetWriteStart?.();
        const invalid = await context.validateBeforeWrite?.();
        if (invalid !== null && invalid !== undefined) return { ok: false, message: invalid };
        if (!isCurrent()) return projectChanged();
        const removed = await fs.deleteProject(projectId, path);
        return removed.ok ? { ok: true } : { ok: false, message: removed.error.message };
      }
      if (!isCurrent()) return projectChanged();
      context.onTargetWriteStart?.();
      const invalid = await context.validateBeforeWrite?.();
      if (invalid !== null && invalid !== undefined) return { ok: false, message: invalid };
      if (!isCurrent()) return projectChanged();
      const written = await fs.writeProject(projectId, path, bytes, context.expected ?? undefined);
      if (!written.ok) return { ok: false, message: written.error.message };
      try {
        const recorded = await historyStore.recordSave(path, bytes, "manual", context.groupId);
        if (recorded.outcome === "uncovered") {
          historyStore.reportProblem(path, `${path} was restored, but its history could not be recorded (${recorded.reason}).`);
        }
      } catch (error) {
        historyStore.reportProblem(path, `${path} was restored, but its history could not be recorded: ${error instanceof Error ? error.message : String(error)}`);
      }
      return { ok: true };
    },
  });
  /** Ask once before a restore replaces unsaved work and capture the exact bytes that confirmation covered. */
  const confirmUnsaved = async (paths: readonly string[]): Promise<ReadonlyMap<string, Uint8Array | null> | null> => {
    for (const path of paths) {
      const open = documents.get(createDocumentIdentity(projectId, path).key);
      if (open !== undefined) {
        await pendingEditsOf(open).settle();
        const refusal = pixelSaveRefusalMessage(open);
        if (refusal !== null) throw new Error(refusal);
      }
    }
    const expected = new Map<string, Uint8Array | null>();
    const dirty: string[] = [];
    for (const path of paths) {
      const current = await restorer().current(path);
      if (!current.ok) throw new Error(current.message);
      expected.set(path, current.bytes?.slice() ?? null);
      if (current.unsaved) dirty.push(path);
    }
    if (dirty.length === 0) return expected;
    const answer = await dialogs.ask({
      message: `${dirty.join(", ")} ${dirty.length === 1 ? "has" : "have"} unsaved changes.`,
      detail: "Restore keeps your unsaved version in history first, then replaces it with the restored version. Cancel changes nothing.",
      choices: [{ id: "restore", label: "Restore" }, { id: "cancel", label: "Cancel" }],
      cancel: "cancel",
    });
    return answer === "restore" ? expected : null;
  };
  const declined = (groupId: string, paths: readonly string[]): GroupRestoreReport => ({ groupId, restoreGroupId: null, files: paths.map((path) => ({ path, result: "failed" as const, message: "Cancelled: nothing was changed." })) });
  let checkpointSequence = 0;
  const checkpoints = createCheckpointGroups({
    fs,
    storage: historyConfiguration.storage,
    projectId,
    hash: sha256Hex,
    newId: () => `history-${Date.now().toString(36)}-${(++checkpointSequence).toString(36)}`,
    time: () => new Date().toISOString(),
    maxCurationFileBytes: () => historyConfiguration.policy().maxCoveredBytes,
    ...(options.revalidateCheckpointCreation === undefined ? {} : { revalidateCreation: options.revalidateCheckpointCreation }),
    async guard(path, removing, _intended, context) {
      const open = documents.get(createDocumentIdentity(projectId, path).key);
      if (open === undefined) {
        const external = await options.externalHistory?.current(path);
        if ((removing || context?.discardHistory === true) && external != null
          || context?.discardHistory === true && options.isExternalCustomEditorOpen?.(path) === true) {
          return `${path} is open in another editor. Close it, then retry this checkpoint operation.`;
        }
        return null;
      }
      await pendingEditsOf(open).settle();
      const pixelRefusal = pixelSaveRefusalMessage(open);
      if (pixelRefusal !== null) return pixelRefusal;
      const snapshot = open.getSnapshot();
      if (snapshot.readOnly !== null) return `${path} is read-only and cannot be restored.`;
      const pending = pendingCuration.get(open.identity.key);
      const exactReviewedPending = context?.curation !== undefined && pending?.document === open
        && pending.state.acceptedRevision === open.editRevision && pending.state.acceptedEditId === snapshot.edits.at(-1)?.editId
        && sameBytes(open.serialize(), context.curation.expectedBuffer);
      if (snapshot.conflict !== null && !exactReviewedPending) return `${path} has an external change; resolve it before restoring.`;
      if (context?.discardHistory === true && snapshot.dirty && context.curation === undefined) {
        return `${path} has unsaved changes; save or discard them before ordered checkpoint recovery.`;
      }
      if (removing) return `${path} is open. Close it, then retry the restore to remove it.`;
      return null;
    },
    async consent(paths, purpose) {
      const scripts = purpose === "reviewed-scripts";
      const answer = await dialogs.ask({
        message: paths.length === 0 ? "Write the reviewed program files?" : `${paths.join(", ")} ${paths.length === 1 ? "already exists" : "already exist"}.`,
        detail: scripts
          ? "History keeps the current files first. Use this only on your own project: another program can change the files or swap a path for a link after the final check. VS Code refuses links it detects; browser-picked folders do not reveal links."
          : "The checkpoint will record the current files before the wizard writes. Continue?",
        choices: [{ id: "continue", label: "Continue" }, { id: "cancel", label: "Cancel" }],
        cancel: "cancel",
      });
      return answer === "continue";
    },
    async current(path) {
      const result = await restorer().current(path);
      if (!result.ok) throw new Error(result.message);
      return result.bytes;
    },
    async write(path, bytes, context) {
      const result = await restorer().apply(path, bytes, context);
      return result.ok ? platformOk(undefined) : platformError("io-error", result.message);
    },
  });
  const checkpointReport = (sourceId: string, group: CheckpointGroup): GroupRestoreReport => ({
    groupId: sourceId,
    restoreGroupId: group.id,
    files: [
      ...group.files.map((file) => ({
        path: file.path,
        result: file.status === "written" ? "restored" as const
          : file.status === "already-as-wanted" ? "already-as-wanted" as const
            : file.status === "kept-uncertain" || file.status === "kept-changed" ? file.status
              : file.status === "uncovered" ? "uncovered" as const : "failed" as const,
        ...(file.message === null ? {} : { message: file.message }),
      })),
      ...group.uncovered.map((file) => ({
        path: file.path,
        result: "uncovered" as const,
        message: file.reason === "size" ? `${file.path} exceeds the history size limit (${file.size} bytes).` : `${file.path} is not a supported history file type.`,
      })),
    ],
  });

  return {
    history: historyStore,
    checkpoints,
    storage: documentStorage,
    openHistoryPreview: (path, bytes, description) => openHistoryPreview(projectId, path, bytes, description),
    async restoreHistoryEntry(entryId) {
      const preview = await historyStore.preview(entryId);
      if (preview === null) return { groupId: entryId, restoreGroupId: null, files: [{ path: "", result: "failed", message: `History entry ${entryId} does not exist.` }] };
      const path = preview.entry.path;
      const protection = await checkpoints.curationProtection(path);
      if (!protection.ok) return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: protection.error.message }] };
      if (protection.value !== null) return {
        groupId: entryId,
        restoreGroupId: null,
        files: [{
          path,
          result: "curation-review-required",
          message: `${path} is protected by prior structural curation and must be routed through its recorded owner for fresh review.`,
          curationGroups: protection.value.groups,
        }],
      };
      const open = documents.get(createDocumentIdentity(projectId, path).key);
      const initialRefusal = open === undefined ? null : pixelSaveRefusalMessage(open);
      if (initialRefusal !== null) return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: initialRefusal }] };
      let expectedBefore: ReadonlyMap<string, Uint8Array | null> | null;
      try { expectedBefore = await confirmUnsaved([path]); }
      catch (error) {
        return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: error instanceof Error ? error.message : String(error) }] };
      }
      if (expectedBefore === null) return declined(entryId, [path]);
      const currentOpen = documents.get(createDocumentIdentity(projectId, path).key);
      const afterConfirmation = currentOpen === undefined ? null : pixelSaveRefusalMessage(currentOpen);
      if (afterConfirmation !== null) return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: afterConfirmation }] };
      if (currentOpen !== undefined && currentOpen.getSnapshot().dirty) {
        const unsaved = expectedBefore.get(path);
        if (unsaved === undefined || unsaved === null) return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: `${path} changed after the restore was requested, so the newer work was not replaced.` }] };
        try {
          const kept = await historyStore.keep(path, unsaved, "before-restore");
          const afterKeep = pixelSaveRefusalMessage(currentOpen);
          if (afterKeep !== null) return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: afterKeep }] };
          if (kept.outcome === "uncovered") return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: `${path} is not covered by history; the restore was not performed.` }] };
        } catch (error) {
          return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: `Could not keep your unsaved version of ${path}; the restore was not performed: ${error instanceof Error ? error.message : String(error)}` }] };
        }
        if (documents.get(currentOpen.identity.key) !== currentOpen || !sameBytes(currentOpen.serialize(), unsaved)) {
          return { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: `${path} changed after the restore was requested, so the newer work was not replaced.` }] };
        }
      }
      const result = await checkpoints.restoreTargets([{ path, bytes: preview.bytes, expectedBefore: expectedBefore.get(path) ?? null }], entryId);
      return result.ok ? checkpointReport(entryId, result.value) : { groupId: entryId, restoreGroupId: null, files: [{ path, result: "failed", message: result.error.message }] };
    },
    async restoreHistoryGroup(groupId, restoreOptions) {
      const listed = await checkpoints.list();
      if (!listed.ok) return { groupId, restoreGroupId: null, files: [{ path: "", result: "failed", message: listed.error.message }] };
      const source = listed.value.find((entry) => entry.id === groupId);
      if (source === undefined || !("files" in source)) return { groupId, restoreGroupId: null, files: [{ path: "", result: "failed", message: "Checkpoint group does not exist or is unreadable." }] };
      const selected = source.files.map((file) => file.path).filter((path) => restoreOptions?.only === undefined || restoreOptions.only.includes(path));
      for (const path of selected) {
        const protection = await checkpoints.curationProtection(path);
        if (!protection.ok) return { groupId, restoreGroupId: null, files: [{ path, result: "failed", message: protection.error.message }] };
        if (protection.value !== null) return {
          groupId,
          restoreGroupId: null,
          files: [{
            path,
            result: "curation-review-required",
            message: `${path} is protected by prior structural curation and must be routed through its recorded owner for fresh review.`,
            curationGroups: protection.value.groups,
          }],
        };
      }
      const result = await checkpoints.restore(groupId, { ...restoreOptions, confirmBefore: confirmUnsaved });
      return result.ok ? checkpointReport(groupId, result.value) : {
        groupId,
        restoreGroupId: null,
        files: selected.map((path) => ({ path, result: "failed" as const, message: result.error.message })),
      };
    },
    async createNamedCheckpoint(name) {
      const targets: CheckpointTarget[] = [];
      const uncovered: CheckpointUncovered[] = [];
      const pending = [""];
      while (pending.length > 0) {
        const folder = pending.pop()!;
        const listed = await fs.listProject(projectId, folder);
        if (!listed.ok) throw new Error(`Could not list ${folder === "" ? "the project" : folder}: ${listed.error.message}`);
        for (const item of listed.value) {
          const path = folder === "" ? item.name : `${folder}/${item.name}`;
          const folded = foldPath(path);
          if (item.kind === "directory") {
            if ([".tkr-history", ".tkr-exports", "saved", ".git", "node_modules"].includes(folded)) continue;
            pending.push(path);
          } else if (item.kind === "file") {
            const current = await restorer().current(path);
            if (!current.ok) throw new Error(current.message);
            if (current.bytes === null) continue;
            const coverage = historyStore.coverage(path, current.bytes.byteLength);
            if (coverage.covered) targets.push({ path, bytes: null });
            else uncovered.push({ path, reason: coverage.reason, size: current.bytes.byteLength });
          }
        }
      }
      targets.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      uncovered.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      const result = await checkpoints.createNamedCheckpoint(name, targets, uncovered);
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
    document: {
      edited(event) {
        const history = historyOf(event.document);
        history.undo.push(event.editId);
        history.redo.length = 0;
      },
    },
    open,
    adopt(document, pending) {
      const key = document.identity.key;
      if (document.identity.projectId !== projectId || documents.has(key) || opening.has(key)) return false;
      if (pending !== null) {
        const exactAcceptedBuffer = sameBytes(document.serialize(), pending.acceptedBuffer);
        const currentHead = document.getSnapshot().edits.at(-1)?.editId;
        const exactAcceptedEdit = pending.authorityExactAtBackup && exactAcceptedBuffer && currentHead === pending.acceptedEditId;
        pendingCuration.set(key, {
          document,
          state: exactAcceptedEdit ? { ...pending, acceptedRevision: document.editRevision } : pending,
        });
      }
      documents.set(key, document);
      startWatching();
      return true;
    },
    documents: () => [...documents.values()],
    opening: () => [...opening.values()].map(({ path }) => path),
    pendingEdits: pendingEditsOf,
    hasPendingSaveAs(document) { return (pendingSaveAsByDocument.get(document) ?? 0) > 0; },
    curationPending(path) {
      return pendingCuration.get(createDocumentIdentity(projectId, path).key)?.state ?? null;
    },
    async discardCurationPending(path, acceptedEditId, isReceivingCurrent = null) {
      const pending = pendingCuration.get(createDocumentIdentity(projectId, path).key);
      if (pending === undefined || pending.state.acceptedEditId !== acceptedEditId) return { ok: false, reason: "failed", failure: { document: path, kind: "changed", code: null, message: "The pending curation revision is no longer current; newer work was kept." } };
      const { document, state } = pending;
      const revertReviewed = async (): Promise<RevertOutcome> => {
        if (pendingCuration.get(document.identity.key) !== pending) {
          return { ok: false, reason: "failed", failure: { document: path, kind: "changed", code: null, message: "The pending curation revision is no longer current; newer work was kept." } };
        }
        const settled = await pendingEditsOf(document).settle("query");
        if (!settled.ok) return { ok: false, reason: "failed", failure: { document: path, kind: "changed", code: null, message: settled.message } };
        const head = document.getSnapshot().edits.at(-1)?.editId ?? null;
        if (!state.authorityExactAtBackup || isReceivingCurrent?.() === false || documents.get(document.identity.key) !== document || document.editRevision !== state.acceptedRevision || head !== state.acceptedEditId) {
          return { ok: false, reason: "failed", failure: { document: path, kind: "changed", code: null, message: "The document changed after curation was accepted; newer edits were kept. Review the retained buffer before discarding it." } };
        }
        const reviewRevert = (document as AnyDocument & { readonly revertReviewed?: ReviewedRevert }).revertReviewed;
        const reverted = reviewRevert !== undefined
          ? await reviewRevert.call(document, state.acceptedEditId, state.acceptedBuffer, state.priorUnreceiptedBuffer, isReceivingCurrent ?? (() => true))
          : await document.revert(state.acceptedEditId);
        if (!reverted.ok) return { ok: false, reason: "failed", failure: reverted.failure };
        if (pendingCuration.get(document.identity.key) === pending) pendingCuration.delete(document.identity.key);
        await pendingEditsOf(document).settle("revert");
        return { ok: true };
      };
      if (options.discardCurationPending === undefined) return revertReviewed();
      try { return await options.discardCurationPending(document, revertReviewed); }
      catch (error) {
        return { ok: false, reason: "failed", failure: { document: path, kind: "read", code: null, message: error instanceof Error ? error.message : String(error) } };
      }
    },
    undo(document) {
      const history = historyOf(document.identity.key);
      // An id that is no longer in force (a revert dropped it, a reload started a new history) is skipped, never undone.
      for (let editId = history.undo.pop(); editId !== undefined; editId = history.undo.pop()) {
        const undone = document.undo(editId);
        if (undone.ok) {
          history.redo.push(editId);
          return undone;
        }
        if (undone.reason === "read-only") return undone;
      }
      return { ok: false, reason: "nothing-to-undo" };
    },
    redo(document) {
      const history = historyOf(document.identity.key);
      for (let editId = history.redo.pop(); editId !== undefined; editId = history.redo.pop()) {
        const redone = document.redo(editId);
        if (redone.ok) {
          history.undo.push(editId);
          return redone;
        }
        if (redone.reason === "read-only") return redone;
      }
      return { ok: false, reason: "nothing-to-redo" };
    },
    async saveAll(reason: HistoryReason = "manual") {
      const results: SaveAllEntry[] = [];
      // Save All is explicit: each view applies the field being typed in, and one that cannot be stored refuses that
      // document's save with its reason instead of being written around. Each document settles immediately before its own
      // write, not all up front: a field typed into a later document while an earlier one writes is settled too, so no
      // document is saved around text the author entered after Save All began. Every view's accepted requests complete
      // before that document's dirty flag is read.
      for (const document of [...documents.values()]) {
        if (documents.get(document.identity.key) !== document) continue;
        const outcome = await pendingEditsOf(document).settle("explicit");
        if (!outcome.ok) {
          results.push({ document: document.identity.path, result: { ok: false, failure: { document: document.identity.path, kind: "format", code: null, message: outcome.message } } });
          continue;
        }
        const pixelRefusal = pixelSaveRefusalMessage(document);
        if (pixelRefusal !== null) {
          results.push({ document: document.identity.path, result: { ok: false, failure: { document: document.identity.path, kind: "format", code: null, message: pixelRefusal } } });
          continue;
        }
        if (!document.getSnapshot().dirty) continue;
        results.push({ document: document.identity.path, result: await document.save(reason) });
      }
      return results;
    },
    close: closeDocument,
    attachView(document) {
      if (documents.get(document.identity.key) !== document) throw new Error("Cannot attach a view to a document outside this workspace.");
      let attached = views.get(document);
      if (attached === undefined) {
        attached = new Set();
        views.set(document, attached);
      }
      const leases = attached;
      let closing: Promise<CloseResult> | undefined;
      const lease: DocumentViewLease = {
        close: () => closing ??= closeDocument(document, lease).then((result) => {
          if (!result.closed) closing = undefined;
          return result;
        }),
        dispose: () => {
          leases.delete(lease);
          if (leases.size === 0 && views.get(document) === leases) views.delete(document);
        },
      };
      leases.add(lease);
      return lease;
    },
    release,
    async revert(document, confirmation = "ask") {
      const pending = pendingCuration.get(document.identity.key);
      // Ask about the version in force without touching the author's field text; the revert reason is sent only once the
      // user confirmed and the document was actually reverted, so a Cancel keeps the drafts.
      await pendingEditsOf(document).settle("query");
      const snapshot = document.getSnapshot();
      // The edit in force when the user answers: an edit accepted while the question was open is not silently dropped.
      let head = snapshot.edits.at(-1)?.editId ?? null;
      if (confirmation === "ask" && (snapshot.dirty || snapshot.conflict !== null || pendingEditsOf(document).holdsDraft() || pixelSaveRefusal(document) !== null)) {
        const answer = await dialogs.ask({
          message: `Revert ${document.identity.path} to the version on disk?`,
          detail: "Your unsaved changes are discarded.",
          choices: [
            { id: "revert", label: "Revert to Saved" },
            { id: "cancel", label: "Cancel" },
          ],
          cancel: "cancel",
        });
        if (answer === "cancel") return { ok: false, reason: "cancelled" };
        head = document.getSnapshot().edits.at(-1)?.editId ?? null;
      }
      const currentPending = pendingCuration.get(document.identity.key);
      if (documents.get(document.identity.key) !== document || currentPending !== pending) {
        return { ok: false, reason: "failed", failure: { document: document.identity.path, kind: "changed", code: null, message: "The document or pending curation revision changed while Revert was awaiting confirmation; newer work was kept." } };
      }
      if (pending !== undefined) {
        const discarded = await this.discardCurationPending(document.identity.path, pending.state.acceptedEditId);
        if (!discarded.ok) return discarded;
        return discarded;
      }
      const pendingEdits = pendingEditsOf(document);
      const hadDraftBeforeRevert = pendingEdits.holdsDraft();
      const draftRevisionBeforeRevert = pendingEdits.draftRevision();
      const unlock = pendingEdits.acquireLock();
      try {
        const reverted = await document.revert(head);
        if (!reverted.ok) return { ok: false, reason: "failed", failure: reverted.failure };
        const newerDraftArrived = pendingEdits.draftRevision() !== draftRevisionBeforeRevert
          || (!hadDraftBeforeRevert && pendingEdits.holdsDraft());
        if (newerDraftArrived) {
          return {
            ok: false,
            reason: "failed",
            failure: {
              document: document.identity.path,
              kind: "changed",
              code: null,
              message: "A newer field draft was entered while Revert was reading the file; newer work was kept.",
            },
          };
        }
        await pendingEdits.settle("revert");
        return reverted;
      } finally {
        unlock();
      }
    },
    saveCopy,
    async saveAs(document) {
      pendingSaveAsByDocument.set(document, (pendingSaveAsByDocument.get(document) ?? 0) + 1);
      try {
        const refused = copyRefusal(document);
      if (refused !== null) return { ok: false, reason: "failed", failure: { document: document.identity.path, message: refused } };
      const settled = await pendingEditsOf(document).settle("explicit");
      if (!settled.ok) return { ok: false, reason: "failed", failure: { document: document.identity.path, message: settled.message } };
      const afterSettlement = copyRefusal(document);
      if (afterSettlement !== null) return { ok: false, reason: "failed", failure: { document: document.identity.path, message: afterSettlement } };
      const source = document.identity.path;
      const requested = await dialogs.pickSavePath({ document: source, suggested: source });
      if (requested === null) return { ok: false, reason: "cancelled" };
      const failed = (path: string, message: string): SaveAsOutcome => ({ ok: false, reason: "failed", failure: { document: path, message } });
      const afterDialog = copyRefusal(document);
      if (afterDialog !== null) return failed(source, afterDialog);
      const target = toSlashes(requested);
      if (target === "" || target.startsWith("/") || target.split("/").some((part) => part === "" || part === "." || part === "..")) {
        return failed(requested, `${requested} is not a path inside the project.`);
      }
      const copy = async (): Promise<SaveAsOutcome> => {
        const resolved = await resolveDocumentPath(fs, target);
        if (!resolved.ok) return failed(target, resolved.kind === "case-conflict" ? resolved.message : `Could not check ${target}: ${resolved.error.message}`);
        const identity = createDocumentIdentity(projectId, resolved.path);
        if (identity.key === document.identity.key) {
          // The destination lookup took time: settle any new work immediately before saving the same document.
          const settled = await pendingEditsOf(document).settle("explicit");
          const refusal = copyRefusal(document);
          if (refusal !== null) return failed(source, refusal);
          if (!settled.ok) return failed(source, settled.message);
          const saved = await document.save();
          return saved.ok ? { ok: true, document } : failed(source, saved.failure.message);
        }
        if (documents.has(identity.key) || opening.has(identity.key) || savingAs.has(identity.key)) {
          return failed(resolved.path, `${resolved.path} is open, opening, or being saved; choose another destination.`);
        }
        let finishCopy!: () => void;
        const copying = new Promise<void>((resolve) => { finishCopy = resolve; });
        savingAs.set(identity.key, copying);
        try {
          // The destination and any collision are settled before anything is written (D3.4). A main file is not named by
          // any other document, so Save As has no references to update.
          if (resolved.exists) {
            const stat = await fs.stat(resolved.path);
            if (stat.ok && stat.value.kind === "directory") return failed(resolved.path, `${resolved.path} is a folder.`);
            const answer = await dialogs.ask({
              message: `${resolved.path} already exists. Replace it?`,
              detail: `Its content is replaced by ${source}'s.`,
              choices: [
                { id: "replace", label: "Replace" },
                { id: "cancel", label: "Cancel" },
              ],
              cancel: "cancel",
            });
            if (answer === "cancel") return { ok: false, reason: "cancelled" };
          }
          // A lookup or confirmation can leave time for new field edits. Settle them before copying.
          const settled = await pendingEditsOf(document).settle("explicit");
          if (!settled.ok) return failed(resolved.path, settled.message);
          const copied = document.getSnapshot();
          const written = await saveCopy(document, identity);
          if (!written.ok) return failed(resolved.path, written.failure.message);
          // Read the copy without registering it. A failed Save As must not strand an invisible open destination.
          const reopened = await (kindById(document.kind)?.open(documentStorage, identity) ?? Promise.resolve<ReopenFailure>(UNKNOWN_KIND));
          if (!reopened.ok) {
            return failed(resolved.path, `${resolved.path} was written but could not be opened: ${reopened.error.document}: ${reopened.error.error.message}`);
          }
          // Text typed into a field during the write is in neither the copy nor the model's revision: replacing the source
          // would drop it, so it stays open with that text. Settling can hand over a new accepted edit, so compare after it.
          const late = await pendingEditsOf(document).settle("guard");
          if (!late.ok) return failed(resolved.path, `${resolved.path} was written, but ${source} ${late.kind === "held" ? "still holds text typed during Save As" : "could not hand over its latest edits"} and remains open: ${late.message.replace(/\.+$/, "")}.`);
          if (!sameRevision(document.getSnapshot(), copied)) {
            return failed(resolved.path, `${resolved.path} was written, but ${source} changed during Save As and remains open with its work.`);
          }
          if (disposed || documents.has(identity.key) || opening.has(identity.key)) {
            return failed(resolved.path, `${resolved.path} was written but is already open or opening; ${source} remains open.`);
          }
          register(reopened.document);
          startWatching();
          // Other views still own the source. Otherwise this view replaces it with the newly opened copy (D1.3).
          // A concurrent Save As may still be writing from this clean source; release it only after all copies settle.
          if ((views.get(document)?.size ?? 0) <= 1) releaseAfterSaveAsByDocument.set(document, copied);
          return { ok: true, document: reopened.document };
        } finally {
          savingAs.delete(identity.key);
          finishCopy();
        }
      };
        return await (kindForPath(target)?.id === "tileset" ? withTilesetProjectWriteLock(projectId, copy) : copy());
      } finally {
        const pending = pendingSaveAsByDocument.get(document) ?? 0;
        if (pending <= 1) {
          pendingSaveAsByDocument.delete(document);
          const releaseSnapshot = releaseAfterSaveAsByDocument.get(document);
          releaseAfterSaveAsByDocument.delete(document);
          const current = document.getSnapshot();
          const pendingEdits = pendingEditsOf(document);
          if (releaseSnapshot !== undefined
            && (views.get(document)?.size ?? 0) <= 1
            && !current.saving
            && sameRevision(current, releaseSnapshot)
            && !pendingEdits.busy()
            && !pendingEdits.holdsDraft()) {
            releaseDocument(document);
          }
        } else {
          pendingSaveAsByDocument.set(document, pending - 1);
        }
        releaseWhenWritesSettle(document);
      }
    },
    dispose() {
      disposed = true;
      void watch?.then((handle) => handle?.dispose());
      for (const deferred of releaseAfterWriteByDocument.values()) deferred.unsubscribe();
      releaseAfterWriteByDocument.clear();
      documents.clear();
      histories.clear();
      views.clear();
      pendingByDocument.clear();
    },
  };
}

function joinPath(folder: string, rest: string): string {
  return folder === "" ? rest : `${folder}/${rest}`;
}
