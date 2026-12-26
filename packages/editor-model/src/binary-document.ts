import type { FormatError, Result } from "@tk-reawakened/core";
import type { FileSystemService, PlatformError, PlatformResult } from "@tk-reawakened/platform-services";
import type { HistoryReason } from "./document-history.ts";
import type { DocumentIdentity } from "./identity.ts";
import { registerBinaryDocumentAccess } from "./binary-document-internal.ts";
import { HistoryRetentionLedger } from "./binary-history-retention.ts";

/**
 * The binary document of ADR 0022 D2 and ADR 0026 decision 3 replays accepted edits over the opened file.
 * One class owns save, conflict, revert and Undo; a kind supplies its codec and, when private captures are needed,
 * a bounded history policy. Public history contains command summaries, never private restored models or image buffers.
 * The codec keeps the original version and unknown residue (AD-18), so untouched file data round-trips exactly.
 */

/**
 * A restore of an earlier saved version (ADR 0022 D12.10 item 9). It is an accepted edit like any other, so undo takes it
 * back in the session, but no codec command can express "this whole file"; the record carries no payload because the
 * document keeps the restored model itself.
 */
export interface VersionRestoreCommand {
  readonly type: "restore-version";
}

/** An accepted command with the id the host undoes it by (AD-19) and the words an undo menu shows. */
export interface EditRecord<Command = unknown> {
  readonly editId: string;
  readonly label: string;
  readonly command: Command | VersionRestoreCommand;
}

/** Why a document can be viewed but never edited (ADR 0022 D2.1). */
export interface ReadOnlyReason {
  readonly code: "no-same-version-writer" | "history-preview";
  readonly message: string;
}

/** What a failed save reports: it names the document and says why (ADR 0022 D3.3). */
export interface SaveFailure {
  /** The document's project-relative path. */
  readonly document: string;
  /**
   * `write`: the host refused the bytes, or the file could not be checked before writing; `format`: the model could not
   * be encoded; `read-only`: no writer exists; `conflict`: another program changed the file since the editor last read or
   * wrote it, so nothing was written (ADR 0022 D3.5, D11.3).
   */
  readonly kind: "write" | "format" | "read-only" | "conflict";
  /** The host's error code when `kind` is `write`; `null` when the host gave none (it threw or rejected instead of answering). */
  readonly code: PlatformError["code"] | null;
  /** One sentence naming the document and the cause, safe to show. */
  readonly message: string;
}

/**
 * A change on disk the editor did not make (ADR 0022 D3.5). The local version and the version on disk are both kept,
 * and nothing is written, until the user chooses between them.
 */
export interface ExternalChange {
  /** The document's project-relative path. */
  readonly document: string;
  /** `changed`: the file now holds other bytes; `deleted`: the file is gone. */
  readonly kind: "changed" | "deleted";
  /**
   * The codec's short name for the version on disk (a main file's game title), to compare with the local one; `null` when
   * the file is gone or is not a file this kind reads, in which case it cannot be loaded either.
   */
  readonly externalTitle: string | null;
  /** One sentence naming the document and what happened, safe to show. */
  readonly message: string;
}

/** How the user settles an external change: keep the local version (the next save may replace the file) or load the file's. */
export type ConflictChoice = "keep-local" | "reload";

export type ConflictResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "no-conflict" | "cannot-keep-local" | "cannot-reload"; readonly message: string };

/**
 * What `checkExternal` found: the file is as the document last read or wrote it; it changed and the clean document now
 * shows the new version; it changed under unsaved work (or cannot be loaded) and is now a conflict; or its state cannot
 * be established, including when it matches a write the host did not report durable.
 */
export type ExternalCheck = "unchanged" | "reloaded" | "conflict" | "unknown";

/** Why a revert did not happen. The document is left as it was. */
export interface RevertFailure {
  readonly document: string;
  /**
   * `read`: the file could not be read (or is gone); `format`: it is not a main file this editor reads; `changed`: an
   * edit was accepted after the revert was asked for, or the disk still matches an unreceipted write, so reverting
   * cannot be proven safe.
   */
  readonly kind: "read" | "format" | "changed";
  readonly code: PlatformError["code"] | null;
  readonly message: string;
}

export type RevertResult = { readonly ok: true } | { readonly ok: false; readonly failure: RevertFailure };

/** An immutable view of the document at one moment. A new object is made for every change; an unchanged document returns the same object. */
export interface DocumentSnapshot<Command = unknown> {
  readonly identity: DocumentIdentity;
  /** True when the applied commands differ from what was last saved (ADR 0022 D3.2). */
  readonly dirty: boolean;
  /** Non-null when the document can only be viewed (D2.1). */
  readonly readOnly: ReadOnlyReason | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** The applied commands, oldest first. The last one's `editId` is the one the host undoes (AD-19). */
  readonly edits: readonly EditRecord<Command>[];
  readonly saving: boolean;
  /** The last save's failure, kept until a later save starts; the edits it could not write stay in the model (D3.3). */
  readonly saveError: SaveFailure | null;
  /** A change on disk that waits for the user's choice (D3.5); while it waits, no save writes the file. */
  readonly conflict: ExternalChange | null;
}

/** Why a command was refused. A refused command changes nothing (ADR 0022 D3.1). */
export interface Rejection {
  readonly reason: "read-only" | "invalid";
  readonly message: string;
  /**
   * The command was well formed and would change nothing (the board already shows it). A caller that wants to treat the
   * no-op as a successful non-edit — a paste selecting its destination, say — can, and says so in its own words.
   */
  readonly unchanged?: true;
}

export type ApplyResult =
  /**
   * `amended`: the command replaced the latest edit's command instead of adding one (`ApplyOptions.coalesce`). The edit
   * keeps its id, so a host that already holds that id in its undo stack adds nothing (#3385).
   */
  | { readonly ok: true; readonly editId: string; readonly amended?: true }
  | { readonly ok: false; readonly rejection: Rejection };

export type HistoryResult =
  | { readonly ok: true; readonly editId: string }
  | { readonly ok: false; readonly reason: "nothing-to-undo" | "nothing-to-redo" | "stale-edit" | "read-only" };

export type SaveResult = { readonly ok: true } | { readonly ok: false; readonly failure: SaveFailure };

/** The document a view binds to: `getSnapshot()` and `subscribe()` (ADR 0025 decision 4), and the commands. */
export interface EditorDocument<Snapshot extends DocumentSnapshot<unknown>, Command> {
  /** The registered kind of this document (ADR 0026 decision 1). */
  readonly kind: string;
  readonly identity: DocumentIdentity;
  /** Monotonic accepted document/history revision; save status and other snapshot bookkeeping do not advance it. */
  readonly editRevision: number;
  getSnapshot(): Snapshot;
  /** Call `listener` after every change to the snapshot; the returned function removes it. */
  subscribe(listener: () => void): () => void;
  /** Apply an edit command and return either its edit identity or a rejection. */
  apply(command: Command, options?: ApplyOptions): ApplyResult;
  /** Return the current model encoded as a fresh byte array, including edits not yet written to storage. */
  serialize(): Uint8Array;
  /** Undo the latest applied edit. With `editId`, only that edit, and only while it is still the latest (AD-19). */
  undo(editId?: string): HistoryResult;
  /** Redo the latest undone edit. With `editId`, only that edit. */
  redo(editId?: string): HistoryResult;
  /**
   * Write the current model through the host and mark the document clean only when the host reports the bytes written
   * (ADR 0022 D3.3). Edits made while the write is in flight stay dirty. Saves run one after another. The promise never
   * rejects: a refused, thrown or rejected write is a `SaveFailure` value, and one failed save does not stop the next.
   *
   * Before writing, the file is read and compared with the bytes the document last read or wrote. If another program
   * changed it, nothing is written: the save fails with `conflict` and the change waits in `conflict` (D3.5, D11.3).
   */
  save(reason?: HistoryReason, options?: SaveOptions): Promise<SaveResult>;
  /**
   * Read the file and compare it with what the document last read or wrote, after any save in flight. A clean document
   * follows the file (nothing local can be lost); a dirty one keeps its work and the change waits for `resolveConflict`.
   * Hosts that watch files call this on every change they see (D3.5).
   */
  checkExternal(): Promise<ExternalCheck>;
  /**
   * Settle a waiting external change. `keep-local` allows the next save to replace a compatible file (kept in history
   * first, D12.10 item 5); `reload` shows the file's version, and when the document holds unsaved work and has a
   * history sink it first keeps that work, so the answer is then a promise that settles after the record exists.
   */
  resolveConflict(choice: ConflictChoice): ConflictResult | Promise<ConflictResult>;
  /**
   * Apply an earlier saved version as one accepted edit (D12.10 item 9). It is dirty until saved, undoable like any edit,
   * and refused when the document is read-only or the bytes are not a file this kind reads.
   */
  restoreVersion(bytes: Uint8Array, label?: string): ApplyResult;
  /**
   * Go back to the file on disk. If it still holds the last saved revision, the edits after that revision are dropped and
   * the history before it is kept; otherwise the document is reloaded from the file with an empty history. Confirming
   * the loss is the caller's job (D3.6), which is why a caller that asked the user first passes the `editId` in force
   * when it asked: an edit accepted since then makes the revert refuse (`changed`) instead of discarding it.
   */
  revert(expectedHead?: string | null): Promise<RevertResult>;
  /**
   * Write the current content to `target` (Save As, D3.4). This document is not changed: it keeps its identity, its
   * history and its dirty state (D1.3). The caller checks the destination for collisions first.
   */
  saveAs(storage: DocumentStorage, target: DocumentIdentity): Promise<SaveResult>;
}

/**
 * How a command joins history. A form field's typing is one gesture: each keystroke is applied at once, so the document is
 * unsaved (and every host's Save All and close prompt see it) from the first character, while Undo takes back the whole
 * gesture, as a text editor's typing does (#3385).
 */
export interface ApplyOptions {
  /**
   * The gesture this command belongs to. When the latest edit carries the same key, is the top of history (nothing to
   * redo) and has not been saved, the command replaces that edit's command and keeps its id.
   */
  readonly coalesce?: string;
  /** Refuse a delayed edit if anything changed after the view read the document, even if Undo put the old bytes back. */
  readonly expectedRevision?: number;
}

/** What a save may carry besides its reason. */
export interface SaveOptions {
  /** The checkpoint group this save belongs to (D12.2). */
  readonly groupId?: string | null;
}

/**
 * Where a document tells history about a save (ADR 0022 D12.10 items 4 and 5). The workspace supplies it over the history
 * store; a document opened without one keeps no history.
 */
export interface DocumentHistorySink {
  /** Before a file is replaced: keep the bytes about to be replaced unless history holds them. A failure stops the write. */
  keepBeforeWrite(path: string, previous: Uint8Array | null, reason: HistoryReason, groupId?: string | null): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
  /** After a durable write: record the new content. A failure is reported by the sink and does not undo the write. */
  recorded(path: string, bytes: Uint8Array, reason: HistoryReason, groupId: string | null): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
}

/** Project-identified filesystem operations used by a document (ADR 0022 D1.1), and the history sink when the host keeps history. */
export type DocumentStorage = Pick<FileSystemService, "readProject" | "writeProject"> & {
  readonly history?: DocumentHistorySink;
};

export type OpenError =
  /** The host could not read the file. */
  | { readonly kind: "read"; readonly document: string; readonly error: PlatformError }
  /** The bytes are not a main file this reader accepts (the reader's located error, AD-18); the document is not opened at all. */
  | { readonly kind: "format"; readonly document: string; readonly error: FormatError };

/**
 * What a kind supplies (ADR 0026 decision 3). Every function is pure: the same inputs give the same result, and none
 * touches the host.
 */
export interface DocumentCodec<Model, Command, Fields extends object = Record<never, never>> {
  /** The registered kind identifier (ADR 0026 decision 1). */
  readonly kind: string;
  /** Read `bytes`; a file the reader refuses is not opened. `path` locates its errors. */
  read(bytes: Uint8Array, path: string): Result<Model>;
  /** Encode a model; the writer emits the version the model was read at (AD-18). */
  write(model: Model): Result<Uint8Array>;
  /** `null` when the writer reproduces `bytes` exactly, which is what a same-version writer means (ADR 0022 D2.1). */
  readOnlyReason(model: Model, bytes: Uint8Array): ReadOnlyReason | null;
  /** The persisted revision, when a format has multiple versions. Only compared when replacing an external file. */
  formatVersion?(model: Model): string | number | undefined;
  /** A persisted revision from a recognizable header, even when this reader does not support the revision. */
  formatVersionInBytes?(bytes: Uint8Array): string | number | undefined;
  /** A distinguishable on-disk representation, for example binary versus text under one extension. */
  formatRepresentationInBytes?(bytes: Uint8Array): string | undefined;
  /** Whether `value`, which arrived from a webview or a script, has the shape of this kind's commands; a value that does not is never applied. */
  isCommand(value: unknown): value is Command;
  /** Capture an immutable, standalone command that must never coalesce; return null for ordinary edits. */
  captureStandalone?(command: Command): Command | null;
  /** Apply one command. Pure, and total: a command `refuse` does not reject always produces a model. */
  apply(model: Model, command: Command): Model;
  /** The words an undo menu shows for `command` (AD-19). */
  label(command: Command): string;
  /** Refuse a command whose result the writer cannot store or the reader would not give back, or that changes nothing; `null` accepts it. */
  refuse(next: Model, command: Command, previous: Model): Rejection | null;
  /** A short name for a model, shown beside a conflict so the user can tell the versions apart; `null` when it has none. */
  summary(model: Model): string | null;
  /** The snapshot fields this kind adds to the shared ones. */
  fields(model: Model, revision?: number): Fields;
  /**
   * Why `model` must not be written yet, or `null`. A model may hold work the file cannot store (text typed into a field
   * that is not a value yet): it is part of the document and its history, so the document stays unsaved, but a save or
   * Save As refuses with this sentence and writes nothing (#3385). Backups still encode the stored values.
   */
  unsaved?(model: Model): string | null;
}

/** One immutable backing allocation shared by private history entries. */
export interface BinaryHistoryResource {
  readonly identity: object;
  readonly charge: readonly number[];
}

/** Direct entry cost and a replayable inventory, without copying shared inventories into every entry. */
export interface BinaryHistoryRetention {
  readonly charge: readonly number[];
  readonly resources: () => Iterable<BinaryHistoryResource>;
}

/** Optional private payload accounting and a separate public command projection. */
export interface BinaryHistoryPolicy<Model, Command, HistoryCommand> {
  readonly project: (command: Command) => HistoryCommand;
  /** Bounded histories use standalone commands, never coalesced produced models. */
  readonly retained: {
    readonly limits: readonly number[];
    /** Measure requests before capture; retained inventories must describe the accepted immutable capture. */
    readonly measure: (model: Model, command: Command) => BinaryHistoryRetention | Rejection;
    readonly measureRestore: (restored: Model) => BinaryHistoryRetention | Rejection;
  } | null;
}

export type OpenResult<Document> =
  | { readonly ok: true; readonly document: Document }
  | { readonly ok: false; readonly error: OpenError };

/** Read the file at `identity.path` through `storage` and open it with `codec`. */
export function openBinaryDocument<Model, Command, Fields extends object>(
  codec: DocumentCodec<Model, Command, Fields>, storage: DocumentStorage, identity: DocumentIdentity,
): Promise<OpenResult<BinaryDocument<Model, Command, Fields>>>;
export function openBinaryDocument<Model, Command, Fields extends object, HistoryCommand>(
  codec: DocumentCodec<Model, Command, Fields>, storage: DocumentStorage, identity: DocumentIdentity,
  policy: BinaryHistoryPolicy<Model, Command, HistoryCommand>,
): Promise<OpenResult<BinaryDocument<Model, Command, Fields, HistoryCommand>>>;
export async function openBinaryDocument<Model, Command, Fields extends object>(
  codec: DocumentCodec<Model, Command, Fields>,
  storage: DocumentStorage,
  identity: DocumentIdentity,
  policy: BinaryHistoryPolicy<Model, Command, unknown> = { project: (command) => command, retained: null },
): Promise<OpenResult<BinaryDocument<Model, Command, Fields, unknown>>> {
  const captured = Object.freeze({ ...identity });
  const read = await storage.readProject(captured.projectId, captured.path);
  if (!read.ok) return { ok: false, error: { kind: "read", document: captured.path, error: read.error } };
  return createBinaryDocument(codec, storage, captured, read.value, policy);
}

/**
 * Open a document over bytes already in hand. A file the codec's reader refuses is not opened. A file it reads is then
 * written back once, in memory: if the writer does not give the same bytes the document opens **read-only** with the
 * reason, because a read-write open needs a same-version writer and the editor never converts on open (ADR 0022 D2.1).
 */
export function createBinaryDocument<Model, Command, Fields extends object>(
  codec: DocumentCodec<Model, Command, Fields>, storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array,
): OpenResult<BinaryDocument<Model, Command, Fields>>;
export function createBinaryDocument<Model, Command, Fields extends object, HistoryCommand>(
  codec: DocumentCodec<Model, Command, Fields>, storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array,
  policy: BinaryHistoryPolicy<Model, Command, HistoryCommand>,
): OpenResult<BinaryDocument<Model, Command, Fields, HistoryCommand>>;
export function createBinaryDocument<Model, Command, Fields extends object>(
  codec: DocumentCodec<Model, Command, Fields>,
  storage: DocumentStorage,
  identity: DocumentIdentity,
  bytes: Uint8Array,
  policy: BinaryHistoryPolicy<Model, Command, unknown> = { project: (command) => command, retained: null },
): OpenResult<BinaryDocument<Model, Command, Fields, unknown>> {
  const opened = bytes.slice();
  const read = codec.read(opened, identity.path);
  if (!read.ok) return { ok: false, error: { kind: "format", document: identity.path, error: read.error } };
  return { ok: true, document: new BinaryDocument(codec, storage, identity, read.value, opened, policy) };
}

/** @internal Keep a recovered revision unsaved until this document actually writes it or explicitly reloads it. */
export function markRecoveredDocumentDirty(document: EditorDocument<DocumentSnapshot<unknown>, unknown>): void {
  if (!(document instanceof BinaryDocument)) throw new Error("Recovery requires a document created by the editor model.");
  document.markRecoveredDirty();
}

/** @internal Make a document created over saved history bytes a read-only preview: it never edits and never saves (D12.10 item 13). */
export function markHistoryPreview(document: EditorDocument<DocumentSnapshot<unknown>, unknown>, message: string): void {
  if (!(document instanceof BinaryDocument)) throw new Error("A history preview requires a document created by the editor model.");
  document.markPreview(message);
}
/** @internal Retire a saved structural edit and its predecessors without dropping edits made after that save. */
export function retireSavedDocumentUndo<Snapshot extends DocumentSnapshot<unknown>, Command>(
  document: EditorDocument<Snapshot, Command>,
  structuralEditId: string,
): boolean {
  if (!(document instanceof BinaryDocument)) throw new Error("Checkpoint recovery requires a document created by the editor model.");
  return document.retireSavedUndo(structuralEditId);
}

export function firstDifference(a: Uint8Array, b: Uint8Array): number | null {
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index += 1) if (a[index] !== b[index]) return index;
  return a.length === b.length ? null : shared;
}

/** The one class every binary kind uses (ADR 0026 decision 3); a kind is its `DocumentCodec`. */
export class BinaryDocument<Model, Command, Fields extends object = Record<never, never>, HistoryCommand = Command>
  implements EditorDocument<DocumentSnapshot<HistoryCommand> & Fields, Command>
{
  readonly kind: string;
  readonly identity: DocumentIdentity;
  readonly #codec: DocumentCodec<Model, Command, Fields>;
  readonly #storage: DocumentStorage;
  readonly #historyPolicy: BinaryHistoryPolicy<Model, Command, HistoryCommand>;
  readonly #retention: HistoryRetentionLedger | null;
  /** The model the file held when it was opened or last reloaded; the applied commands are replayed over it. */
  #base: Model;
  /** The bytes `#base` was read from: a read-only document's content, which Save As copies unchanged. */
  #opened: Uint8Array;
  #readOnly: ReadOnlyReason | null;
  readonly #listeners = new Set<() => void>();
  /** Every command ever accepted and not discarded: `#applied` of them are in force, the rest can be redone. */
  readonly #stack: StackRecord<Command, Model, HistoryCommand>[] = [];
  #applied = 0;
  /** How many commands were in force when the file was last written, or `null` when that state can no longer be reached. */
  #savedAt: number | null = 0;
  /**
   * How many edits were in force at the last save attempt, refused or not. A gesture is never continued past one: the
   * next keystroke is a new edit, so a host that schedules autosave and backups from edit events sees it (#3385).
   */
  #sealedAt: number | null = null;
  /** A recovered revision needs a successful write, not another writer's coincidentally equal bytes. */
  #recoveryRequiresWrite = false;
  /** Changes to the model or history, including edits that are subsequently undone. */
  #generation = 0;
  /** Never reset, so an edit id is never reused, even after a reload: a host still holding an old id gets `stale-edit`. */
  #nextId = 1;
  #model: Model;
  /** The comparison baseline: the bytes last read or successfully written, or `null` when known absent. */
  #disk: Uint8Array | null;
  /** Bytes of the most recent write the host did not report durable, until a write succeeds or Revert accepts another version. */
  #failedWrite: Uint8Array | null = null;
  /** Failed bytes are attributable to our write only until a newer disk baseline is accepted. */
  #failedWriteMatchesBaseline = false;
  /** A change on disk waiting for the user's choice, with the bytes found (`null`: the file is gone). */
  #external: {
    readonly bytes: Uint8Array | null;
    readonly change: ExternalChange;
    readonly refusal: string | null;
    readonly version: string | number | undefined;
  } | null = null;
  /** The user chose to keep this document's version over a changed file: the next write keeps the other version first (D12.10 item 5). */
  #keptLocalOverExternal = false;
  /** Revision accepted by Keep Local; later undo/restore must not convert it on write. */
  #keptLocalOverExternalVersion: string | number | undefined;
  /** Saves asked for and not yet finished. */
  #pending = 0;
  #reviewedSaveActive = false;
  #saveError: SaveFailure | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #snapshot: DocumentSnapshot<HistoryCommand> & Fields;

  constructor(codec: DocumentCodec<Model, Command, Fields>, storage: DocumentStorage, identity: DocumentIdentity, model: Model, bytes: Uint8Array,
    ...[policy]: [Command, HistoryCommand] extends [HistoryCommand, Command]
      ? [policy?: BinaryHistoryPolicy<Model, Command, HistoryCommand>]
      : [policy: BinaryHistoryPolicy<Model, Command, HistoryCommand>]) {
    this.#codec = codec;
    // The constructor permits omission only for the ordinary identity history type.
    this.#historyPolicy = policy ?? { project: (command) => command as unknown as HistoryCommand, retained: null };
    this.#retention = this.#historyPolicy.retained === null ? null : new HistoryRetentionLedger(this.#historyPolicy.retained.limits);
    this.kind = codec.kind;
    this.identity = Object.freeze({ ...identity });
    this.#storage = storage;
    this.#base = model;
    this.#model = model;
    this.#opened = bytes;
    this.#disk = bytes;
    this.#readOnly = codec.readOnlyReason(model, bytes);
    this.#snapshot = this.#makeSnapshot();
    registerBinaryDocumentAccess(this, {
      read: (revision) => revision === this.#generation ? { ok: true, value: this.#model } : { ok: false },
      find: (predicate) => this.#retention?.find(predicate) ?? null,
    });
  }

  markPreview(message: string): void {
    this.#readOnly = { code: "history-preview", message };
    this.#publish();
  }

  markRecoveredDirty(): void {
    this.#recoveryRequiresWrite = true;
    this.#savedAt = null;
    this.#publish();
  }
  retireSavedUndo(structuralEditId: string): boolean {
    const index = this.#stack.findIndex((record) => record.editId === structuralEditId);
    const boundary = index + 1;
    if (this.#readOnly !== null || index < 0 || this.#applied < boundary || this.#savedAt !== boundary
      || this.#pending !== 0 || this.#external !== null || this.#recoveryRequiresWrite
      || this.#failedWrite !== null || this.#disk === null) return false;
    const baseline = this.#replayTo(boundary);
    const encoded = this.#codec.write(baseline);
    if (!encoded.ok || !sameBytes(encoded.value, this.#disk)) return false;
    this.#base = baseline;
    this.#opened = encoded.value.slice();
    for (const retention of this.#retentions(0, boundary)) this.#retention!.release(retention);
    this.#stack.splice(0, boundary);
    let previous: PublicHistoryLink<HistoryCommand> | null = null;
    for (let remaining = 0; remaining < this.#stack.length; remaining += 1) {
      const record = this.#stack[remaining]!;
      previous = publicHistoryLink(record.publicHistory.record, previous);
      this.#stack[remaining] = { ...record, publicHistory: previous };
    }
    this.#applied -= boundary;
    this.#savedAt = 0;
    this.#sealedAt = this.#sealedAt === null ? null : Math.max(0, this.#sealedAt - boundary);
    this.#model = this.#replay();
    this.#generation += 1;
    this.#publish();
    return true;
  }

  serialize(): Uint8Array {
    if (this.#readOnly !== null) return this.#opened.slice();
    const encoded = this.#codec.write(this.#model);
    if (!encoded.ok) throw new Error(`Could not serialize ${this.identity.path}: ${encoded.error.message}`);
    return encoded.value.slice();
  }

  /** Accepted edits and history navigation advance this; save-status publications do not. */
  get editRevision(): number {
    return this.#generation;
  }
  getSnapshot(): DocumentSnapshot<HistoryCommand> & Fields {
    return this.#snapshot;
  }
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  apply(command: Command, options: ApplyOptions = {}): ApplyResult {
    if (this.#readOnly !== null) {
      return { ok: false, rejection: { reason: "read-only", message: this.#readOnly.message } };
    }
    if (options.expectedRevision !== undefined && options.expectedRevision !== this.#generation) {
      return { ok: false, rejection: { reason: "invalid", message: "The board changed while this edit was open. Recheck the selection before applying. Nothing was changed." } };
    }
    if (!this.#codec.isCommand(command)) {
      return { ok: false, rejection: { reason: "invalid", message: `The ${this.#codec.kind} command is malformed.` } };
    }
    let retained = this.#historyPolicy.retained?.measure(this.#model, command) ?? null;
    if (retained !== null && "reason" in retained) return { ok: false, rejection: retained };
    const budgetRefusal = retained === null ? null : this.#retention!.refuse(retained, this.#retentions(this.#applied));
    if (budgetRefusal !== null) return { ok: false, rejection: budgetRefusal };
    const standalone = this.#codec.captureStandalone?.(command) ?? null;
    const accepted = standalone ?? command;
    if (retained !== null && accepted !== command) {
      const capturedRetention = this.#historyPolicy.retained!.measure(this.#model, accepted);
      if ("reason" in capturedRetention) return { ok: false, rejection: capturedRetention };
      const capturedRefusal = this.#retention!.refuse(capturedRetention, this.#retentions(this.#applied));
      if (capturedRefusal !== null) return { ok: false, rejection: capturedRefusal };
      retained = capturedRetention;
    }
    const coalesce = standalone === null && this.#retention === null ? options.coalesce : undefined;
    const amended = this.#amend(accepted, coalesce);
    if (amended !== null) return amended;
    const next = this.#codec.apply(this.#model, accepted);
    const refusal = this.#codec.refuse(next, accepted, this.#model);
    if (refusal !== null) return { ok: false, rejection: refusal };
    const editId = `edit-${this.#nextId}`;
    const label = this.#codec.label(accepted);
    const record: StackRecord<Command, Model, HistoryCommand> = {
      editId, label, command: accepted, retention: retained,
      publicHistory: publicHistoryLink({ editId, label, command: this.#historyPolicy.project(accepted) }, this.#stack[this.#applied - 1]?.publicHistory ?? null),
      ...(coalesce === undefined ? {} : { coalesce }),
    };
    this.#nextId += 1;
    // A new command discards what could have been redone; a saved state inside the discarded part can never be reached again.
    this.#truncate(this.#applied);
    this.#stack.push(record);
    if (retained !== null) this.#retention!.retain(retained);
    if (this.#savedAt !== null && this.#savedAt > this.#applied) this.#savedAt = null;
    this.#applied += 1;
    this.#generation += 1;
    this.#model = next;
    this.#publish();
    return { ok: true, editId: record.editId };
  }

  /**
   * Continue the latest edit when `coalesce` continues its gesture; `null` when the command must be a new edit.
   * Only the top of history is amended, never a saved state and never under a redo branch, so no host's undo stack and
   * no save point can disagree with the model.
   */
  #amend(command: Command, coalesce: string | undefined): ApplyResult | null {
    if (coalesce === undefined || this.#applied !== this.#stack.length) return null;
    const top = this.#stack[this.#applied - 1];
    if (top === undefined || top.coalesce !== coalesce || top.restored !== undefined || this.#savedAt === this.#applied || this.#sealedAt === this.#applied) return null;
    const current = this.#model;
    const next = this.#codec.apply(current, command);
    if (next === current) return { ok: true, editId: top.editId, amended: true };
    // Typing back to the value before the gesture leaves the gesture's edit in place with nothing in it, as a text editor's
    // typing does.
    const refusal = this.#codec.refuse(next, command, current);
    if (refusal !== null) return { ok: false, rejection: refusal };
    // The record keeps the model the whole gesture produced, not only its latest command: a gesture may set a value and
    // then hold text (#3385), and replaying the latest command alone would drop what came before it in the gesture.
    const label = this.#codec.label(command);
    this.#stack[this.#applied - 1] = {
      ...top, label, command, gesture: next,
      publicHistory: publicHistoryLink({ editId: top.editId, label, command: this.#historyPolicy.project(command) }, top.publicHistory.previous),
    };
    this.#generation += 1;
    this.#model = next;
    this.#publish();
    return { ok: true, editId: top.editId, amended: true };
  }

  restoreVersion(bytes: Uint8Array, label = "Restore a saved version"): ApplyResult {
    if (this.#readOnly !== null) return { ok: false, rejection: { reason: "read-only", message: this.#readOnly.message } };
    const read = this.#codec.read(bytes.slice(), this.identity.path);
    if (!read.ok) return { ok: false, rejection: { reason: "invalid", message: `That version is not a file this editor reads: ${read.error.message}` } };
    const readOnly = this.#codec.readOnlyReason(read.value, bytes);
    if (readOnly !== null) {
      return { ok: false, rejection: { reason: "read-only", message: `Cannot restore this version in the open editor: ${readOnly.message} Close the file to restore its original bytes.` } };
    }
    const retained = this.#historyPolicy.retained?.measureRestore(read.value) ?? null;
    if (retained !== null && "reason" in retained) return { ok: false, rejection: retained };
    const budgetRefusal = retained === null ? null : this.#retention!.refuse(retained, this.#retentions(this.#applied));
    if (budgetRefusal !== null) return { ok: false, rejection: budgetRefusal };
    const editId = `edit-${this.#nextId}`;
    const command: VersionRestoreCommand = Object.freeze({ type: "restore-version" });
    const record: StackRecord<Command, Model, HistoryCommand> = {
      editId, label, command, restored: read.value, retention: retained,
      publicHistory: publicHistoryLink<HistoryCommand>({ editId, label, command }, this.#stack[this.#applied - 1]?.publicHistory ?? null),
    };
    this.#nextId += 1;
    this.#truncate(this.#applied);
    this.#stack.push(record);
    if (retained !== null) this.#retention!.retain(retained);
    if (this.#savedAt !== null && this.#savedAt > this.#applied) this.#savedAt = null;
    this.#applied += 1;
    this.#generation += 1;
    this.#model = read.value;
    this.#publish();
    return { ok: true, editId: record.editId };
  }

  undo(editId?: string): HistoryResult {
    if (this.#readOnly !== null) return { ok: false, reason: "read-only" };
    const latest = this.#stack[this.#applied - 1];
    if (latest === undefined) return { ok: false, reason: "nothing-to-undo" };
    if (editId !== undefined && editId !== latest.editId) return { ok: false, reason: "stale-edit" };
    this.#applied -= 1;
    this.#generation += 1;
    this.#model = this.#replay();
    this.#publish();
    return { ok: true, editId: latest.editId };
  }

  redo(editId?: string): HistoryResult {
    if (this.#readOnly !== null) return { ok: false, reason: "read-only" };
    const next = this.#stack[this.#applied];
    if (next === undefined) return { ok: false, reason: "nothing-to-redo" };
    if (editId !== undefined && editId !== next.editId) return { ok: false, reason: "stale-edit" };
    this.#applied += 1;
    this.#generation += 1;
    this.#model = this.#replay();
    this.#publish();
    return { ok: true, editId: next.editId };
  }

  save(reason: HistoryReason = "manual", options: SaveOptions = {}): Promise<SaveResult> {
    if (this.#reviewedSaveActive) {
      const path = this.identity.path;
      return Promise.resolve(this.#failNow({ document: path, kind: "write", code: null, message: `A reviewed curation save of ${path} is already in progress.` }));
    }
    return this.#save(reason, options, null);
  }

  /** @internal Use the checkpoint's reviewed disk baseline, never an unreviewed conflict resolution. */
  async saveReviewed(groupId: string, reviewedDisk: { readonly bytes: Uint8Array | null }, editId: string, hasReceipt: () => boolean): Promise<{
    readonly saved: SaveResult;
    readonly retirement: { readonly beforeRevision: number; readonly afterRevision: number } | null;
  }> {
    this.#reviewedSaveActive = true;
    try {
      const saved = await this.#save("manual", { groupId }, reviewedDisk);
      const beforeRevision = this.#generation;
      const retirement = saved.ok && hasReceipt() && this.retireSavedUndo(editId)
        ? { beforeRevision, afterRevision: this.#generation }
        : null;
      return { saved, retirement };
    } finally {
      this.#reviewedSaveActive = false;
    }
  }

  #save(reason: HistoryReason, options: SaveOptions, reviewedDisk: { readonly bytes: Uint8Array | null } | null): Promise<SaveResult> {
    const path = this.identity.path;
    if (this.#readOnly !== null) {
      return Promise.resolve(
        this.#failNow({ document: path, kind: "read-only", code: null, message: `${path} is read-only: ${this.#readOnly.message}` }),
      );
    }
    // The revision this save writes is fixed now, when it is asked for: the commands in force, identified by the last
    // one's id, and the bytes they make. Edits made after this call are not part of it and stay dirty (ADR 0022 D3.3).
    const revision = this.#applied;
    const outgoingVersion = this.#codec.formatVersion?.(this.#model);
    this.#sealedAt = revision;
    const head = this.#stack[revision - 1]?.editId ?? null;
    const unsaved = this.#codec.unsaved?.(this.#model) ?? null;
    if (unsaved !== null) {
      return Promise.resolve(this.#failNow({ document: path, kind: "format", code: null, message: `Nothing was saved to ${path}: ${unsaved}` }));
    }
    const encoded = this.#codec.write(this.#model);
    if (!encoded.ok) {
      return Promise.resolve(
        this.#failNow({ document: path, kind: "format", code: null, message: `Could not save ${path}: ${encoded.error.message}` }),
      );
    }
    const bytes = encoded.value;
    this.#pending += 1;
    // A later save starts: the failure of an earlier one is no longer news, and is not shown beside "Saving…".
    this.#saveError = null;
    this.#publish();
    // `#write` settles every outcome into a `SaveResult`, so the chain never holds a rejection and the next save runs.
    const groupId = options.groupId ?? null;
    const run = this.#queue.then(() => this.#write(path, bytes, revision, head, outgoingVersion, reason, groupId, reviewedDisk));
    this.#queue = run;
    return run;
  }

  checkExternal(): Promise<ExternalCheck> {
    // Behind any save in flight: the file it is writing is this document's own change, not another program's.
    const run = this.#queue.then(() => this.#check());
    this.#queue = run;
    return run;
  }

  resolveConflict(choice: "keep-local"): ConflictResult;
  resolveConflict(choice: ConflictChoice): ConflictResult | Promise<ConflictResult>;
  resolveConflict(choice: ConflictChoice): ConflictResult | Promise<ConflictResult> {
    const path = this.identity.path;
    const external = this.#external;
    if (external === null) return { ok: false, reason: "no-conflict", message: `${path} has no change on disk waiting for a choice.` };
    if (choice === "keep-local") {
      // D2.1 also protects a replacement discovered after open: choosing which edits to keep is not a format conversion.
      const externalVersion = external.version ?? (external.bytes === null ? undefined : this.#codec.formatVersionInBytes?.(external.bytes));
      const refusal = external.refusal ?? differingFormatVersions(this.#codec.formatVersion?.(this.#model), externalVersion);
      if (refusal !== null) {
        return { ok: false, reason: "cannot-keep-local", message: `Cannot save your version over ${path}: ${refusal} Keep the file on disk and save your edits to a separate file.` };
      }
      // The file now holds the other version: the next save replaces it, by the user's choice. Until then no revision of
      // this document is on disk, so it is dirty even if undo comes back to what was saved before. The other version is
      // kept in history before that write (D12.10 item 5).
      this.#disk = external.bytes;
      this.#failedWriteMatchesBaseline = false;
      this.#external = null;
      this.#keptLocalOverExternal = true;
      this.#keptLocalOverExternalVersion = externalVersion;
      if (this.#readOnly === null) this.#savedAt = null;
      this.#publish();
      return { ok: true };
    }
    const sink = this.#storage.history;
    const dirty = this.#savedAt !== this.#applied && this.#readOnly === null;
    if (!dirty) return this.#reloadExternal(external);
    // Unsaved work is about to be replaced by the file's version: keep it first, and stop the choice if that fails.
    const encoded = this.#codec.write(this.#model);
    if (!encoded.ok) return { ok: false, reason: "cannot-reload", message: `Your unsaved version of ${path} could not be encoded to keep it, so the file's version was not loaded: ${encoded.error.message}` };
    if (sink === undefined) return this.#reloadExternal(external);
    // The choice is bound to the revision it was made on: an edit accepted while its history is being recorded is kept,
    // and the reload does not erase it (D12.10 item 5, D14.4).
    const generation = this.#generation;
    const run = this.#queue.then(async (): Promise<ConflictResult> => {
      if (this.#external !== external) return { ok: false, reason: "no-conflict", message: `${path} has no change on disk waiting for a choice.` };
      const kept = await sink.keepBeforeWrite(path, encoded.value, "before-conflict-resolution");
      if (!kept.ok) return { ok: false, reason: "cannot-reload", message: `Your unsaved version of ${path} could not be kept in history, so the file's version was not loaded: ${kept.message}` };
      if (this.#generation !== generation) {
        return { ok: false, reason: "cannot-reload", message: `${path} was edited after you chose the version on disk. Your newer edit and your earlier unsaved version are both kept in history; choose again to load the file's version.` };
      }
      return this.#reloadExternal(external);
    });
    this.#queue = run;
    return run;
  }

  #reloadExternal(external: { readonly bytes: Uint8Array | null }): ConflictResult {
    const path = this.identity.path;
    if (external.bytes === null || !this.#load(external.bytes)) {
      return {
        ok: false,
        reason: "cannot-reload",
        message: external.bytes === null
          ? `${path} is no longer on disk, so there is no version to load; keep yours or close the document.`
          : `This editor cannot read the version of ${path} on disk. Your work is still open; save it to a separate file if you want to keep it.`,
      };
    }
    this.#publish();
    return { ok: true };
  }

  revert(expectedHead?: string | null): Promise<RevertResult> {
    return this.#queueRevert(expectedHead, null, null, null);
  }

  /** @internal Copy the latest write whose failed durability still matches this document's disk baseline. */
  unreceiptedWriteBuffer(): Uint8Array | null {
    return this.#failedWriteMatchesBaseline && this.#failedWrite !== null ? this.#failedWrite.slice() : null;
  }

  /** @internal Compare accepted and earlier unreceipted bytes after the receiving boundary's fresh disk read. */
  revertReviewed(expectedHead: string, acceptedBuffer: Uint8Array, priorUnreceiptedBuffer: Uint8Array | null, isCurrent: () => boolean): Promise<RevertResult> {
    return this.#queueRevert(expectedHead, isCurrent, acceptedBuffer, priorUnreceiptedBuffer);
  }

  #queueRevert(expectedHead: string | null | undefined, isCurrent: (() => boolean) | null, acceptedBuffer: Uint8Array | null, priorUnreceiptedBuffer: Uint8Array | null): Promise<RevertResult> {
    const head = expectedHead === undefined ? (this.#stack[this.#applied - 1]?.editId ?? null) : expectedHead;
    const generation = this.#generation;
    const run = this.#queue.then(() => this.#revert(head, generation, isCurrent, acceptedBuffer, priorUnreceiptedBuffer));
    this.#queue = run;
    return run;
  }


  async saveAs(storage: DocumentStorage, target: DocumentIdentity): Promise<SaveResult> {
    const destination = target.path;
    let bytes: Uint8Array;
    if (this.#readOnly !== null) {
      // A read-only document has no edits: a copy of the file is the file, never a conversion (D2.1).
      bytes = this.#opened.slice();
    } else {
      this.#sealedAt = this.#applied;
      const unsaved = this.#codec.unsaved?.(this.#model) ?? null;
      if (unsaved !== null) return { ok: false, failure: { document: destination, kind: "format", code: null, message: `Nothing was saved to ${destination}: ${unsaved}` } };
      const encoded = this.#codec.write(this.#model);
      if (!encoded.ok) {
        return { ok: false, failure: { document: destination, kind: "format", code: null, message: `Could not save ${destination}: ${encoded.error.message}` } };
      }
      bytes = encoded.value;
    }
    // A read-only Save As intentionally copies the original bytes, but never replaces another incompatible file.
    const version = this.#codec.formatVersion?.(this.#model);
    const previous = await this.#readDisk(storage, target);
    if (!previous.ok) return { ok: false, failure: { document: destination, kind: "write", code: previous.error.code, message: `Could not save ${destination}: its existing content could not be checked: ${previous.error.message}` } };
    if (previous.bytes !== null) {
      const read = this.#codec.read(previous.bytes, destination);
      const representation = this.#codec.formatRepresentationInBytes?.(bytes);
      const existingRepresentation = this.#codec.formatRepresentationInBytes?.(previous.bytes);
      const refusal = !read.ok
        ? `This editor cannot read the file on disk: ${read.error.message}.`
        : this.#replacementRefusal(read, previous.bytes)
          ?? differingFormatVersions(version, this.#codec.formatVersion?.(read.value))
          ?? differingRepresentations(representation, existingRepresentation);
      if (refusal !== null) return { ok: false, failure: { document: destination, kind: "read-only", code: null, message: `Cannot replace ${destination}: ${refusal} Choose a separate file.` } };
      if (storage.history !== undefined) {
        const kept = await storage.history.keepBeforeWrite(destination, previous.bytes, "checkpoint", null);
        if (!kept.ok) return { ok: false, failure: { document: destination, kind: "write", code: null, message: `Could not save ${destination}: history could not keep the version it would replace, so nothing was written: ${kept.message}` } };
        const current = await this.#readDisk(storage, target);
        if (!current.ok) return { ok: false, failure: { document: destination, kind: "write", code: current.error.code, message: `Could not save ${destination}: its existing content could not be checked: ${current.error.message}` } };
        if (!sameContent(current.bytes, previous.bytes)) return { ok: false, failure: { document: destination, kind: "conflict", code: null, message: `${destination} changed while its previous version was being kept. Nothing was written.` } };
      }
    }
    let written: PlatformResult<void>;
    try {
      written = await storage.writeProject(target.projectId, destination, bytes, previous.bytes ?? undefined);
    } catch (thrown) {
      const reason = thrown instanceof Error ? thrown.message : String(thrown);
      return { ok: false, failure: { document: destination, kind: "write", code: null, message: `Could not save ${destination}: ${reason}` } };
    }
    if (!written.ok) {
      return {
        ok: false,
        failure: { document: destination, kind: "write", code: written.error.code, message: `Could not save ${destination}: ${written.error.message}` },
      };
    }
    await storage.history?.recorded(destination, bytes, "manual", null);
    return { ok: true };
  }

  async #write(path: string, bytes: Uint8Array, revision: number, head: string | null, outgoingVersion: string | number | undefined, reason: HistoryReason, groupId: string | null, reviewedDisk: { readonly bytes: Uint8Array | null } | null): Promise<SaveResult> {
    try {
      this.#saveError = null;
      if (reviewedDisk === null && this.#savedAt === revision && this.#isRevision(revision, head)) return { ok: true };
      // A change already waiting for the user's choice is never written over (D3.5).
      if (reviewedDisk === null && this.#external !== null) return this.#fail(this.#conflictFailure(this.#external.change));
      // A failed write may have changed the file, but the last known baseline remains the comparison point.
      const onDisk = await this.#readDisk();
      if (!onDisk.ok) {
        return this.#fail({
          document: path,
          kind: "write",
          code: onDisk.error.code,
          message: `Could not save ${path}: the file on disk could not be checked first: ${onDisk.error.message}`,
        });
      }
      if (reviewedDisk !== null) {
        if (!sameContent(onDisk.bytes, reviewedDisk.bytes)) {
          return this.#fail(this.#conflictFailure(this.#raise(onDisk.bytes)));
        }
      // Seeing ordinary failed write bytes is not proof of durability: still call the host write.
      } else if (!sameContent(onDisk.bytes, this.#disk)
        && !(this.#failedWriteMatchesBaseline && onDisk.bytes !== null && this.#failedWrite !== null && sameBytes(onDisk.bytes, this.#failedWrite))) {
        if (this.#failedWrite === null && onDisk.bytes !== null && sameBytes(onDisk.bytes, bytes)) {
          // An equal external revision is a valid baseline, but recovery still needs its own successful write.
          this.#disk = onDisk.bytes;
          if (!this.#recoveryRequiresWrite) {
            await this.#storage.history?.recorded(path, bytes, reason, groupId);
            this.#savedAt = this.#isRevision(revision, head) ? revision : null;
            return { ok: true };
          }
        } else {
          const change = this.#raise(onDisk.bytes);
          return this.#fail(this.#conflictFailure(change));
        }
      }
      const sink = this.#storage.history;
      if (reviewedDisk === null && this.#keptLocalOverExternalVersion !== undefined
        && differingFormatVersions(outgoingVersion, this.#keptLocalOverExternalVersion) !== null) {
        return this.#fail({
          document: path,
          kind: "conflict",
          code: null,
          message: `Cannot save ${path}: the version you chose on disk uses format ${this.#keptLocalOverExternalVersion}, but the pending edits use format ${outgoingVersion}. Nothing was saved.`,
        });
      }
      if (sink !== undefined && onDisk.bytes !== null) {
        const kept = await sink.keepBeforeWrite(path, onDisk.bytes, this.#keptLocalOverExternal ? "before-conflict-resolution" : "checkpoint", groupId);
        if (!kept.ok) return this.#fail({ document: path, kind: "write", code: null, message: `Could not save ${path}: history could not keep the version it would replace, so nothing was written: ${kept.message}` });
        // History can yield to a different writer. Do not replace a version that changed during that capture.
        if (reviewedDisk === null) {
          const current = await this.#readDisk();
          if (!current.ok) return this.#fail({ document: path, kind: "write", code: current.error.code, message: `Could not save ${path}: the file on disk could not be checked first: ${current.error.message}` });
          if (!sameContent(current.bytes, onDisk.bytes)) return this.#fail(this.#conflictFailure(this.#raise(current.bytes)));
        }
      }
      let written: PlatformResult<void>;
      try {
        written = await this.#storage.writeProject(this.identity.projectId, path, bytes, onDisk.bytes ?? undefined);
      } catch (thrown) {
        // A host that throws or rejects instead of answering is a failed write like any other (ADR 0022 D3.3).
        return this.#failWrite(path, bytes, null, thrown instanceof Error ? thrown.message : String(thrown));
      }
      if (!written.ok) return this.#failWrite(path, bytes, written.error.code, written.error.message);
      // The version this write replaced is already in history (kept before the write); the new content is recorded now.
      // A failed record leaves the file durable and the document clean, and is reported by the sink (D12.10 item 4).
      await this.#storage.history?.recorded(path, bytes, reason, groupId);
      this.#keptLocalOverExternal = false;
      this.#keptLocalOverExternalVersion = undefined;
      this.#external = null;
      this.#disk = bytes;
      this.#failedWrite = null;
      this.#failedWriteMatchesBaseline = false;
      this.#recoveryRequiresWrite = false;
      // Clean only if that revision is still part of the history: an edit made during the write stays dirty, and an
      // undo followed by a different edit during the write means the written state is gone from the history.
      this.#savedAt = this.#isRevision(revision, head) ? revision : null;
      return { ok: true };
    } finally {
      this.#pending -= 1;
      this.#publish();
    }
  }

  async #check(): Promise<ExternalCheck> {
    const onDisk = await this.#readDisk();
    if (!onDisk.ok) return "unknown";
    if (this.#failedWriteMatchesBaseline && onDisk.bytes !== null && this.#failedWrite !== null
      && sameBytes(onDisk.bytes, this.#failedWrite)) return "unknown";
    if (sameContent(onDisk.bytes, this.#disk)) {
      // The file is back to what this document knows: a change that was waiting is no longer a change.
      if (this.#external !== null) {
        this.#external = null;
        this.#publish();
      }
      return "unchanged";
    }
    const clean = this.#savedAt === this.#applied && this.#external === null;
    // A clean document has nothing of its own to lose, so it follows the file, as a text editor does.
    if (clean && onDisk.bytes !== null && this.#load(onDisk.bytes)) {
      this.#publish();
      return "reloaded";
    }
    const current = this.#readOnly === null ? this.#codec.write(this.#model) : null;
    if (this.#failedWrite === null && onDisk.bytes !== null && current?.ok === true && sameBytes(onDisk.bytes, current.value)) {
      // Another writer produced the current bytes. Recovery still requires its own successful write.
      this.#disk = onDisk.bytes;
      if (!this.#recoveryRequiresWrite) this.#savedAt = this.#applied;
      this.#external = null;
      this.#publish();
      return "unchanged";
    }
    this.#raise(onDisk.bytes);
    this.#publish();
    return "conflict";
  }

  async #revert(expectedHead: string | null, generation: number, isCurrent: (() => boolean) | null, acceptedBuffer: Uint8Array | null, priorUnreceiptedBuffer: Uint8Array | null): Promise<RevertResult> {
    const path = this.identity.path;
    if (isCurrent?.() === false || this.#generation !== generation || (this.#stack[this.#applied - 1]?.editId ?? null) !== expectedHead) {
      return {
        ok: false,
        failure: { document: path, kind: "changed", code: null, message: `Could not revert ${path}: it was edited after the revert was chosen, so nothing was reverted.` },
      };
    }
    const onDisk = await this.#readDisk();
    if (isCurrent?.() === false || this.#generation !== generation || (this.#stack[this.#applied - 1]?.editId ?? null) !== expectedHead) {
      return {
        ok: false,
        failure: { document: path, kind: "changed", code: null, message: `Could not revert ${path}: it was edited after the revert was chosen, so nothing was reverted.` },
      };
    }
    if (!onDisk.ok) {
      return { ok: false, failure: { document: path, kind: "read", code: onDisk.error.code, message: `Could not revert ${path}: ${onDisk.error.message}` } };
    }
    if (onDisk.bytes === null) {
      return { ok: false, failure: { document: path, kind: "read", code: "not-found", message: `Could not revert ${path}: the file is no longer on disk.` } };
    }
    const matchesAcceptedBuffer = acceptedBuffer !== null && sameBytes(onDisk.bytes, acceptedBuffer);
    const matchesEarlierUnreceiptedWrite = acceptedBuffer !== null && (
      (this.#failedWriteMatchesBaseline && this.#failedWrite !== null && sameBytes(onDisk.bytes, this.#failedWrite))
      || (priorUnreceiptedBuffer !== null && sameBytes(onDisk.bytes, priorUnreceiptedBuffer))
    );
    if (matchesAcceptedBuffer || matchesEarlierUnreceiptedWrite) {
      return {
        ok: false,
        failure: { document: path, kind: "changed", code: null, message: `Could not discard the accepted curation buffer for ${path}: accepted or earlier unreceipted bytes are still on disk and durability is not confirmed.` },
      };
    }
    if (this.#savedAt !== null && sameContent(onDisk.bytes, this.#disk)) {
      // The saved revision is still the file: return to it, keep the history before it and drop what came after, as a
      // host's own revert does.
      this.#truncate(this.#savedAt);
      this.#applied = this.#savedAt;
      this.#generation += 1;
      this.#model = this.#replay();
      this.#external = null;
      this.#saveError = null;
      this.#publish();
      return { ok: true };
    }
    if (!this.#load(onDisk.bytes, true)) {
      return {
        ok: false,
        failure: { document: path, kind: "format", code: null, message: `Could not revert ${path}: the file on disk is not a main file this editor reads.` },
      };
    }
    this.#publish();
    return { ok: true };
  }

  /** Replace content with readable `bytes`; explicit discard can clear a different failed write, but not matching failed bytes. */
  #load(bytes: Uint8Array, explicitDiscard = false): boolean {
    const read = this.#codec.read(bytes, this.identity.path);
    if (!read.ok) return false;
    const clearFailedWrite = explicitDiscard && (this.#failedWrite === null || !sameBytes(bytes, this.#failedWrite));
    this.#generation += 1;
    this.#base = read.value;
    this.#model = read.value;
    this.#opened = bytes.slice();
    this.#readOnly = this.#codec.readOnlyReason(read.value, this.#opened);
    this.#truncate(0);
    this.#applied = 0;
    this.#savedAt = clearFailedWrite || this.#failedWrite === null ? 0 : null;
    this.#recoveryRequiresWrite = false;
    this.#keptLocalOverExternal = false;
    this.#keptLocalOverExternalVersion = undefined;
    this.#disk = this.#opened;
    this.#failedWriteMatchesBaseline = false;
    if (clearFailedWrite) this.#failedWrite = null;
    this.#external = null;
    this.#saveError = null;
    return true;
  }

  /** Read the file: its bytes, `null` when it does not exist, or the host's error. A throwing host is an error too. */
  async #readDisk(storage = this.#storage, identity = this.identity): Promise<{ readonly ok: true; readonly bytes: Uint8Array | null } | { readonly ok: false; readonly error: PlatformError }> {
    let read: PlatformResult<Uint8Array>;
    try {
      read = await storage.readProject(identity.projectId, identity.path);
    } catch (thrown) {
      return { ok: false, error: { code: "io-error", message: thrown instanceof Error ? thrown.message : String(thrown) } };
    }
    if (read.ok) return { ok: true, bytes: read.value };
    if (read.error.code === "not-found") return { ok: true, bytes: null };
    return { ok: false, error: read.error };
  }

  #replacementRefusal(read: Result<Model>, bytes: Uint8Array): string | null {
    if (!read.ok) return null;
    return this.#codec.readOnlyReason(read.value, bytes)?.message ?? null;
  }

  /** Keep the version found on disk beside the local one until the user chooses (D3.5). */
  #raise(bytes: Uint8Array | null): ExternalChange {
    const path = this.identity.path;
    const read = bytes === null ? null : this.#codec.read(bytes, path);
    // A failed local write may truncate the file. Only its exact prefix is eligible for explicit recovery, not some
    // other unreadable file that arrived after the failure (such as a newer format this reader does not understand).
    const truncatedWrite = bytes !== null && this.#failedWriteMatchesBaseline && this.#failedWrite !== null
      && bytes.length < this.#failedWrite.length && firstDifference(bytes, this.#failedWrite) === bytes.length;
    const refusal = bytes === null || truncatedWrite
      ? null
      : read === null || !read.ok ? `This editor cannot read the file on disk: ${read?.error.message ?? "the file is not readable"}.`
        : this.#replacementRefusal(read, bytes);
    const change: ExternalChange = bytes === null
      ? { document: path, kind: "deleted", externalTitle: null, message: `${path} was deleted on disk by another program. Your version is kept; keep it to save it again, or close the document.` }
      : {
          document: path,
          kind: "changed",
          externalTitle: read?.ok === true ? this.#codec.summary(read.value) : null,
          message: `${path} was changed on disk by another program. Your version and the one on disk are both kept until you choose.`,
        };
    this.#external = {
      bytes: bytes === null ? null : bytes.slice(),
      change,
      refusal,
      version: !truncatedWrite && read?.ok === true
        ? this.#codec.formatVersion?.(read.value)
        : !truncatedWrite && bytes !== null ? this.#codec.formatVersionInBytes?.(bytes) : undefined,
    };
    return change;
  }

  #conflictFailure(change: ExternalChange): SaveFailure {
    return { document: change.document, kind: "conflict", code: null, message: `${change.message} Nothing was saved.` };
  }

  /**
   * A failed write may leave the file in any state. Keep the comparison baseline and the attempted bytes: seeing those
   * bytes later is not proof of a durable write. Only a successful write report clears this uncertainty.
   */
  #failWrite(path: string, bytes: Uint8Array, code: PlatformError["code"] | null, reason: string): SaveResult {
    this.#savedAt = null;
    this.#failedWrite = bytes;
    this.#failedWriteMatchesBaseline = true;
    return this.#fail({ document: path, kind: "write", code, message: `Could not save ${path}: ${reason}` });
  }

  /** Whether the commands that were in force at `revision` are still the first `revision` commands of the stack. */
  #isRevision(revision: number, head: string | null): boolean {
    return this.#stack.length >= revision && (this.#stack[revision - 1]?.editId ?? null) === head;
  }

  /** Record a failure that will be published with the rest of the save's outcome. */
  #fail(failure: SaveFailure): SaveResult {
    this.#saveError = failure;
    return { ok: false, failure };
  }

  /** Record a failure of a save that never reached the host, and tell the listeners. */
  #failNow(failure: SaveFailure): SaveResult {
    const result = this.#fail(failure);
    this.#publish();
    return result;
  }

  *#retentions(start: number, end = this.#stack.length): Iterable<BinaryHistoryRetention> {
    for (let index = start; index < end; index += 1) {
      const retained = this.#stack[index]!.retention;
      if (retained !== null) yield retained;
    }
  }

  #truncate(length: number): void {
    for (const retained of this.#retentions(length)) this.#retention!.release(retained);
    this.#stack.length = length;
  }

  #replay(): Model {
    return this.#replayTo(this.#applied);
  }

  #replayTo(count: number): Model {
    let model = this.#base;
    for (let index = 0; index < count; index += 1) {
      const record = this.#stack[index];
      if (record !== undefined) model = record.restored ?? record.gesture ?? this.#codec.apply(model, record.command as Command);
    }
    return model;
  }

  #makeSnapshot(): DocumentSnapshot<HistoryCommand> & Fields {
    const edits = publicEdits(this.#stack[this.#applied - 1]?.publicHistory ?? null);
    return {
      ...this.#codec.fields(this.#model, this.#generation),
      identity: this.identity,
      dirty: this.#savedAt !== this.#applied,
      readOnly: this.#readOnly,
      canUndo: this.#readOnly === null && this.#applied > 0,
      canRedo: this.#readOnly === null && this.#applied < this.#stack.length,
      get edits() { return edits(); },
      saving: this.#pending > 0,
      saveError: this.#saveError,
      conflict: this.#external?.change ?? null,
    };
  }

  #publish(): void {
    this.#snapshot = this.#makeSnapshot();
    for (const listener of [...this.#listeners]) {
      // A listener is somebody else's code. If it throws, the document's state and the other listeners are not its to spoil.
      try {
        listener();
      } catch {
        // Nothing to do here: a view that cannot update is that view's fault, and the snapshot it missed is still current.
      }
    }
  }
}

/** A stack entry: a command to replay, or (for a restored version) the model it produced, which no command can express. */
type StackRecord<Command, Model, HistoryCommand> = EditRecord<Command> & {
  readonly publicHistory: PublicHistoryLink<HistoryCommand>;
  readonly retention: BinaryHistoryRetention | null;
  readonly restored?: Model;
  readonly coalesce?: string;
  /** The model an amended gesture produced (#3385); it replaces replaying `command` alone. */
  readonly gesture?: Model;
};

interface PublicHistoryLink<Command> {
  readonly record: EditRecord<Command>;
  readonly previous: PublicHistoryLink<Command> | null;
  readonly length: number;
}

function publicHistoryLink<Command>(record: EditRecord<Command>, previous: PublicHistoryLink<Command> | null): PublicHistoryLink<Command> {
  return Object.freeze({ record: Object.freeze(record), previous, length: (previous?.length ?? 0) + 1 });
}

/** This closure holds only public summaries, never the document or a private replay record. */
function publicEdits<Command>(head: PublicHistoryLink<Command> | null): () => readonly EditRecord<Command>[] {
  let cached: readonly EditRecord<Command>[] | null = null;
  return () => {
    if (cached === null) {
      const records = new Array<EditRecord<Command>>(head?.length ?? 0);
      for (let link = head; link !== null; link = link.previous) records[link.length - 1] = link.record;
      cached = Object.freeze(records);
    }
    return cached;
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return firstDifference(a, b) === null;
}

/** Equal file states: the same bytes, or both absent. */
function sameContent(a: Uint8Array | null, b: Uint8Array | null): boolean {
  return a === null || b === null ? a === b : sameBytes(a, b);
}

function differingFormatVersions(local: string | number | undefined, external: string | number | undefined): string | null {
  return local !== undefined && external !== undefined && local !== external
    ? `The file on disk uses format version ${external}, but your version uses ${local}.`
    : null;
}

function differingRepresentations(local: string | undefined, external: string | undefined): string | null {
  return local !== undefined && external !== undefined && local !== external
    ? `The file on disk uses the ${external} representation, but your version uses ${local}.`
    : null;
}
