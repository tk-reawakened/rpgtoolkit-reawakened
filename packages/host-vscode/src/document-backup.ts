import { BinaryDocument, kindById, markRecoveredDocumentDirty, type AnyDocument, type ApplyOptions, type ApplyResult, type CurationPendingState, type HeldText, type ConflictChoice, type ConflictResult, type DocumentIdentity, type DocumentKind, type DocumentSnapshot, type DocumentStorage, type ExternalCheck, type ExternalChange, type HistoryReason, type HistoryResult, type OpenError, type RevertResult, type SaveFailure, type SaveOptions, type SaveResult } from "@tk-reawakened/editor-model";
import type { PlatformResult } from "@tk-reawakened/platform-services";

/**
 * Hot-exit backups carry an edit revision and editing-history identity so only revisions from one history can be ordered against a curation journal.
 * Older bare, held-text, and reviewed-curation formats remain readable.
 */
const BACKUP_ENVELOPE = "TKR-DOCUMENT-BACKUP-7\n";
const PREVIOUS_BACKUP_ENVELOPE = "TKR-DOCUMENT-BACKUP-6\n";
const OLDER_BACKUP_ENVELOPE = "TKR-DOCUMENT-BACKUP-5\n";
const OLDER_2_BACKUP_ENVELOPE = "TKR-DOCUMENT-BACKUP-4\n";
const LEGACY_BACKUP_ENVELOPE = "TKR-DOCUMENT-BACKUP-3\n";
const HELD_ENVELOPE = "TKR-HELD-TEXT-1\n";
/** The versioned bytes VS Code keeps for a document, held field text, and optional reviewed curation authority. */
export function encodeBackup(document: Pick<AnyDocument, "identity" | "serialize" | "getSnapshot" | "editRevision">, pending: CurationPendingState | null = null, modelRevision = document.editRevision, legacyJournal = false, historyId: string | null = null): Uint8Array {
  const bytes = document.serialize();
  const snapshot = document.getSnapshot();
  const held = parseHeldText("heldText" in snapshot ? snapshot.heldText : {});
  const acceptedBuffer = pending?.acceptedBuffer ?? null;
  const reviewedDisk = pending?.reviewedDisk ?? null;
  const priorUnreceiptedBuffer = pending?.priorUnreceiptedBuffer ?? null;
  const headEditId = snapshot.edits.at(-1)?.editId ?? null;
  const metadata = {
    held,
    modelRevision,
    legacyJournal,
    historyId,
    owner: { projectId: document.identity.projectId, path: document.identity.path },
    documentLength: bytes.byteLength,
    pending: pending === null ? null : {
      path: pending.path,
      groupId: pending.groupId,
      acceptedEditId: pending.acceptedEditId,
      acceptedRevision: pending.acceptedRevision,
      documentLength: bytes.byteLength,
      acceptedBufferLength: pending.acceptedBuffer.byteLength,
      reviewedDiskLength: pending.reviewedDisk?.byteLength ?? null,
      priorUnreceiptedBufferLength: pending.priorUnreceiptedBuffer?.byteLength ?? null,
      authorityExactAtBackup: pending.authorityExactAtBackup
        && document.editRevision === pending.acceptedRevision
        && headEditId === pending.acceptedEditId,
    },
  };
  const header = new TextEncoder().encode(JSON.stringify(metadata));
  const prefix = new TextEncoder().encode(BACKUP_ENVELOPE);
  const headerLength = new Uint8Array(4);
  new DataView(headerLength.buffer).setUint32(0, header.byteLength, true);
  const out = new Uint8Array(prefix.byteLength + headerLength.byteLength + header.byteLength
    + bytes.byteLength + (acceptedBuffer?.byteLength ?? 0) + (reviewedDisk?.byteLength ?? 0) + (priorUnreceiptedBuffer?.byteLength ?? 0));
  let offset = 0;
  out.set(prefix, offset); offset += prefix.byteLength;
  out.set(headerLength, offset); offset += headerLength.byteLength;
  out.set(header, offset); offset += header.byteLength;
  out.set(bytes, offset); offset += bytes.byteLength;
  if (acceptedBuffer !== null) { out.set(acceptedBuffer, offset); offset += acceptedBuffer.byteLength; }
  if (reviewedDisk !== null) { out.set(reviewedDisk, offset); offset += reviewedDisk.byteLength; }
  if (priorUnreceiptedBuffer !== null) out.set(priorUnreceiptedBuffer, offset);
  return out;
}

/** Split a backup into its document bytes, held field text, pending curation authority, and ordering identity. */
export function decodeBackup(backup: Uint8Array): { readonly bytes: Uint8Array; readonly held: Readonly<Record<string, HeldText>>; readonly pending: CurationPendingState | null; readonly modelRevision: number | null; readonly legacyJournal: boolean; readonly owner: { readonly projectId: string; readonly path: string } | null; readonly historyId: string | null } {
  const decoder = new TextDecoder();
  const currentMagic = new TextEncoder().encode(BACKUP_ENVELOPE);
  const previousMagic = new TextEncoder().encode(PREVIOUS_BACKUP_ENVELOPE);
  const olderMagic = new TextEncoder().encode(OLDER_BACKUP_ENVELOPE);
  const older2Magic = new TextEncoder().encode(OLDER_2_BACKUP_ENVELOPE);
  const legacyMagic = new TextEncoder().encode(LEGACY_BACKUP_ENVELOPE);
  const oldMagic = new TextEncoder().encode(HELD_ENVELOPE);
  const startsWith = (magic: Uint8Array): boolean => backup.length >= magic.length && magic.every((byte, index) => backup[index] === byte);
  const currentEnvelope = startsWith(currentMagic);
  const previousEnvelope = startsWith(previousMagic);
  const olderEnvelope = startsWith(olderMagic);
  const older2Envelope = startsWith(older2Magic);
  const legacyEnvelope = startsWith(legacyMagic);
  if (currentEnvelope || previousEnvelope || olderEnvelope || older2Envelope || legacyEnvelope) {
    const magic = currentEnvelope ? currentMagic : previousEnvelope ? previousMagic : olderEnvelope ? olderMagic : older2Envelope ? older2Magic : legacyMagic;
    const lengthOffset = magic.byteLength;
    if (backup.byteLength < lengthOffset + 4) throw new Error("The curation backup envelope is incomplete.");
    const headerLength = new DataView(backup.buffer, backup.byteOffset + lengthOffset, 4).getUint32(0, true);
    const headerOffset = lengthOffset + 4;
    const payloadOffset = headerOffset + headerLength;
    if (payloadOffset > backup.byteLength) throw new Error("The curation backup envelope is incomplete.");
    const parsed: unknown = JSON.parse(decoder.decode(backup.subarray(headerOffset, payloadOffset)));
    if (typeof parsed !== "object" || parsed === null || !("held" in parsed) || !("pending" in parsed)) {
      throw new Error("The curation backup envelope is invalid.");
    }
    const modelRevision = "modelRevision" in parsed ? parsed.modelRevision : null;
    const revisionRequired = currentEnvelope || previousEnvelope || olderEnvelope || older2Envelope;
    if ((revisionRequired && (typeof modelRevision !== "number" || !Number.isSafeInteger(modelRevision) || modelRevision < 0))
      || (modelRevision !== null && (typeof modelRevision !== "number" || !Number.isSafeInteger(modelRevision) || modelRevision < 0))) {
      throw new Error("The curation backup model revision is invalid.");
    }
    const legacyJournalValue = currentEnvelope || previousEnvelope || olderEnvelope ? ("legacyJournal" in parsed ? parsed.legacyJournal : null) : null;
    if ((currentEnvelope || previousEnvelope || olderEnvelope) && typeof legacyJournalValue !== "boolean") throw new Error("The curation backup legacy-journal marker is invalid.");
    const legacyJournal = typeof legacyJournalValue === "boolean" ? legacyJournalValue : false;
    let historyId: string | null = null;
    let owner: { readonly projectId: string; readonly path: string } | null = null;
    if (currentEnvelope) {
      if (!("historyId" in parsed) || !(parsed.historyId === null || (typeof parsed.historyId === "string" && parsed.historyId.length > 0))
        || !("owner" in parsed) || typeof parsed.owner !== "object" || parsed.owner === null || Array.isArray(parsed.owner)
        || !("projectId" in parsed.owner) || typeof parsed.owner.projectId !== "string" || parsed.owner.projectId.length === 0
        || !("path" in parsed.owner) || typeof parsed.owner.path !== "string" || parsed.owner.path.length === 0) {
        throw new Error("The curation backup history identity is invalid.");
      }
      historyId = parsed.historyId;
      owner = { projectId: parsed.owner.projectId, path: parsed.owner.path };
    }
    const held = parseHeldText(parsed.held);
    const envelopeDocumentLength = "documentLength" in parsed ? parsed.documentLength : null;
    if ((currentEnvelope || previousEnvelope) && parsed.pending === null) {
      const documentLength = envelopeDocumentLength;
      if (typeof documentLength !== "number" || !Number.isSafeInteger(documentLength) || documentLength < 0
        || payloadOffset + documentLength !== backup.byteLength) {
        throw new Error("The ordinary backup payload length is invalid.");
      }
      return { bytes: backup.subarray(payloadOffset), held, pending: null, modelRevision, legacyJournal, owner, historyId };
    }
    const pending = parsePendingCuration(parsed.pending, currentEnvelope || previousEnvelope || olderEnvelope);
    if (pending === null) throw new Error("The curation backup is missing its pending authority.");
    if ((currentEnvelope || previousEnvelope) && envelopeDocumentLength !== pending.documentLength) {
      throw new Error("The curation backup document length is inconsistent.");
    }
    const reviewedLength = pending.reviewedDiskLength ?? 0;
    const priorLength = pending.priorUnreceiptedBufferLength ?? 0;
    const expectedLength = payloadOffset + pending.documentLength + pending.acceptedBufferLength + reviewedLength + priorLength;
    if (!Number.isSafeInteger(expectedLength) || expectedLength !== backup.byteLength) {
      throw new Error("The curation backup payload lengths are invalid.");
    }
    const bytesEnd = payloadOffset + pending.documentLength;
    const acceptedEnd = bytesEnd + pending.acceptedBufferLength;
    const reviewedEnd = acceptedEnd + reviewedLength;
    const reviewedDisk = pending.reviewedDiskLength === null ? null : backup.subarray(acceptedEnd, reviewedEnd);
    const priorUnreceiptedBuffer = pending.priorUnreceiptedBufferLength === null ? null : backup.subarray(reviewedEnd);
    return {
      bytes: backup.subarray(payloadOffset, bytesEnd),
      held,
      modelRevision,
      legacyJournal,
      owner,
      historyId,
      pending: {
        path: pending.path,
        groupId: pending.groupId,
        acceptedEditId: pending.acceptedEditId,
        acceptedRevision: pending.acceptedRevision,
        acceptedBuffer: backup.subarray(bytesEnd, acceptedEnd),
        priorUnreceiptedBuffer,
        reviewedDisk,
        authorityExactAtBackup: pending.authorityExactAtBackup,
      },
    };
  }
  if (!startsWith(oldMagic)) return { bytes: backup, held: {}, pending: null, modelRevision: null, legacyJournal: false, owner: null, historyId: null };
  const end = backup.indexOf(0x0a, oldMagic.length);
  if (end < 0) return { bytes: backup, held: {}, pending: null, modelRevision: null, legacyJournal: false, owner: null, historyId: null };
  try {
    const parsed: unknown = JSON.parse(decoder.decode(backup.subarray(oldMagic.length, end)));
    return { bytes: backup.subarray(end + 1), held: parseHeldText(parsed), pending: null, modelRevision: null, legacyJournal: false, owner: null, historyId: null };
  } catch {
    return { bytes: backup, held: {}, pending: null, modelRevision: null, legacyJournal: false, owner: null, historyId: null };
  }
}

/** Stable identity for retiring duplicate, exactly reviewed recovery snapshots across recovered editor views. */
export function encodeRecoveryRetirementIdentity(backup: Uint8Array): Uint8Array | null {
  let decoded: ReturnType<typeof decodeBackup>;
  try { decoded = decodeBackup(backup); }
  catch { return null; }
  const pending = decoded.pending;
  if (decoded.owner === null || pending === null) return null;
  const prior = pending.priorUnreceiptedBuffer !== null
    && !sameContent(pending.priorUnreceiptedBuffer, pending.acceptedBuffer)
    ? pending.priorUnreceiptedBuffer : null;
  const held = Object.entries(decoded.held)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([field, entry]) => [field, entry.text, entry.message]);
  const metadata = new TextEncoder().encode(JSON.stringify({
    owner: decoded.owner,
    held,
    pending: {
      path: pending.path,
      groupId: pending.groupId,
      documentLength: decoded.bytes.byteLength,
      acceptedBufferLength: pending.acceptedBuffer.byteLength,
      reviewedDiskLength: pending.reviewedDisk?.byteLength ?? null,
      priorUnreceiptedBufferLength: prior?.byteLength ?? null,
    },
  }));
  const sections = [metadata, decoded.bytes, pending.acceptedBuffer, pending.reviewedDisk, prior]
    .filter((section): section is Uint8Array => section !== null);
  const identity = new Uint8Array(sections.reduce((length, section) => length + section.byteLength, 0));
  let offset = 0;
  for (const section of sections) {
    identity.set(section, offset);
    offset += section.byteLength;
  }
  return identity;
}

function parseHeldText(value: unknown): Readonly<Record<string, HeldText>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const held: Record<string, HeldText> = {};
  for (const [field, entry] of Object.entries(value)) {
    if (typeof entry !== "object" || entry === null || !("text" in entry) || !("message" in entry)) continue;
    if (typeof entry.text === "string" && typeof entry.message === "string") held[field] = { text: entry.text, message: entry.message };
  }
  return held;
}

type PendingCurationEnvelope = Omit<CurationPendingState, "acceptedBuffer" | "reviewedDisk" | "priorUnreceiptedBuffer"> & {
  readonly documentLength: number;
  readonly acceptedBufferLength: number;
  readonly reviewedDiskLength: number | null;
  readonly priorUnreceiptedBufferLength: number | null;
};

function parsePendingCuration(value: unknown, requirePriorBuffer: boolean): PendingCurationEnvelope | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)
    || !("path" in value) || !("groupId" in value) || !("acceptedEditId" in value) || !("acceptedRevision" in value)
    || !("documentLength" in value) || !("acceptedBufferLength" in value) || !("reviewedDiskLength" in value)
    || !("authorityExactAtBackup" in value) || (requirePriorBuffer && !("priorUnreceiptedBufferLength" in value))) return null;
  const length = (candidate: unknown): candidate is number => typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= 0;
  const priorLength = "priorUnreceiptedBufferLength" in value ? value.priorUnreceiptedBufferLength : null;
  return typeof value.path === "string" && value.path !== ""
    && typeof value.groupId === "string" && value.groupId !== ""
    && typeof value.acceptedEditId === "string" && value.acceptedEditId !== ""
    && typeof value.acceptedRevision === "number" && Number.isSafeInteger(value.acceptedRevision) && value.acceptedRevision >= 0
    && length(value.documentLength) && length(value.acceptedBufferLength)
    && (value.reviewedDiskLength === null || length(value.reviewedDiskLength))
    && (priorLength === null || length(priorLength))
    && typeof value.authorityExactAtBackup === "boolean"
    ? {
      path: value.path, groupId: value.groupId, acceptedEditId: value.acceptedEditId, acceptedRevision: value.acceptedRevision,
      documentLength: value.documentLength, acceptedBufferLength: value.acceptedBufferLength,
      reviewedDiskLength: value.reviewedDiskLength, priorUnreceiptedBufferLength: priorLength, authorityExactAtBackup: value.authorityExactAtBackup,
    }
    : null;
}

export type BackupRecoveryResult =
  | { readonly ok: true; readonly document: AnyDocument; readonly pending: CurationPendingState | null; readonly modelRevision: number | null; readonly legacyJournal: boolean; readonly owner: { readonly projectId: string; readonly path: string } | null; readonly historyId: string | null }
  | { readonly ok: false; readonly error: OpenError };

/** A legacy hot-exit backup has no original disk baseline. Preserve it and require an explicit choice. */
export async function recoverDocument(kind: DocumentKind, storage: DocumentStorage, identity: DocumentIdentity, backup: Uint8Array): Promise<BackupRecoveryResult> {
  let lastRead: PlatformResult<Uint8Array> | undefined;
  let expected: Uint8Array | null | undefined;
  const recordingStorage: DocumentStorage = {
    async readProject(project, path) {
      lastRead = await storage.readProject(project, path);
      const actual = lastRead.ok ? lastRead.value : lastRead.error.code === "not-found" ? null : undefined;
      // A rejected choice must not pass different bytes into the model's check: it can reload a clean model.
      if (expected !== undefined && actual !== undefined && !sameContent(expected, actual)) {
        return { ok: false, error: { code: "io-error", message: "The disk version changed before the recovery choice was applied." } };
      }
      return lastRead;
    },
    writeProject: (project, path, bytes) => storage.writeProject(project, path, bytes),
    ...(storage.history === undefined ? {} : { history: storage.history }),
  };
  const decoded = decodeBackup(backup);
  if (decoded.owner !== null && decoded.pending !== null
    && (decoded.owner.projectId !== identity.projectId || decoded.owner.path !== identity.path)) {
    throw new Error(`The backup belongs to ${decoded.owner.projectId}:${decoded.owner.path}, not ${identity.projectId}:${identity.path}.`);
  }
  if (decoded.pending !== null && decoded.pending.path !== identity.path) {
    throw new Error(`The curation backup belongs to ${decoded.pending.path}, not ${identity.path}; reopen it under its original workspace root to keep the accepted buffer guarded.`);
  }
  const pending = decoded.pending;
  let acceptedAuthorityCanBeRestored = false;
  let recovered: AnyDocument | null = null;
  if (pending !== null && pending.authorityExactAtBackup && pending.reviewedDisk !== null
    && sameContent(decoded.bytes, pending.acceptedBuffer)) {
    const external = await storage.readProject(identity.projectId, identity.path);
    if (external.ok && sameContent(external.value, pending.reviewedDisk)) {
      const baseline = kind.create(recordingStorage, identity, pending.reviewedDisk.slice());
      if (baseline.ok) {
        recovered = baseline.document;
        acceptedAuthorityCanBeRestored = true;
      }
    }
  }
  if (recovered === null) {
    const fromBackup = kind.create(recordingStorage, identity, decoded.bytes.slice());
    if (!fromBackup.ok) return fromBackup;
    recovered = fromBackup.document;
  }
  let recoveredPending = pending;
  const recoveredDocument = recovered;
  if (acceptedAuthorityCanBeRestored && pending !== null) {
    const edit = recoveredDocument.restoreVersion(decoded.bytes, "Recover accepted curation buffer");
    if (!edit.ok) throw new Error(`Could not restore accepted curation buffer for ${identity.path}: ${edit.rejection.message}`);
    recoveredPending = { ...pending, acceptedEditId: edit.editId, acceptedRevision: recoveredDocument.editRevision };
  } else if (pending !== null) {
    recoveredPending = { ...pending, authorityExactAtBackup: false };
  }
  const marker = acceptedAuthorityCanBeRestored ? null : kind.recoveryMarker(recoveredDocument.getSnapshot());
  if (marker === null) {
    markRecoveredDocumentDirty(recoveredDocument);
  } else {
    const edit = recoveredDocument.apply(marker as never);
    if (!edit.ok) throw new Error(`Could not restore backup for ${identity.path}: ${edit.rejection.message}`);
  }
  for (const [field, held] of Object.entries(decoded.held)) {
    const command = { type: "hold-field-text", field, text: held.text, message: held.message };
    if (kind.isCommand(command)) recoveredDocument.apply(command as never);
  }
  const guarded = new RecoveryDocument(kind, recoveredDocument, marker !== null, storage, () => lastRead, (bytes) => { expected = bytes; });
  await guarded.checkExternal();
  return { ok: true, document: guarded as unknown as AnyDocument, pending: recoveredPending, modelRevision: decoded.modelRevision, legacyJournal: decoded.legacyJournal, owner: decoded.owner, historyId: decoded.historyId };
}
/** Recover a main-file backup: `recoverDocument` for the `.gam` kind. */
export function recoverMainDocument(storage: DocumentStorage, identity: DocumentIdentity, backup: Uint8Array): Promise<BackupRecoveryResult> {
  return recoverDocument(kindById("main")!, storage, identity, backup);
}

/** Resolve a recovery conflict with a fresh disk check; ordinary documents use the shared model's resolution. */
export async function resolveRecoveryConflict(document: AnyDocument, choice: ConflictChoice): Promise<ConflictResult> {
  return document instanceof RecoveryDocument ? document.resolveRecovery(choice) : document.resolveConflict(choice);
}

type ReviewedSaveOutcome = {
  readonly saved: SaveResult;
  readonly retirement: { readonly beforeRevision: number; readonly afterRevision: number } | null;
};

class RecoveryDocument {
  readonly kind: string;
  readonly identity: DocumentIdentity;
  readonly #kind: DocumentKind;
  /** Whether recovery added a marker edit to the history (a kind with no marker recovers through the dirty flag alone). */
  readonly #marked: boolean;
  readonly #document: AnyDocument;
  readonly #storage: DocumentStorage;
  readonly #lastRead: () => PlatformResult<Uint8Array> | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #expectRead: (bytes: Uint8Array | null | undefined) => void;
  #pending = true;
  #observed: Uint8Array | null | undefined;
  #change: ExternalChange;
  #saveError: SaveFailure | null = null;
  #snapshot: DocumentSnapshot<unknown>;
  #resolution: Promise<unknown> = Promise.resolve();

  constructor(kind: DocumentKind, document: AnyDocument, marked: boolean, storage: DocumentStorage, lastRead: () => PlatformResult<Uint8Array> | undefined, expectRead: (bytes: Uint8Array | null | undefined) => void) {
    this.#kind = kind;
    this.#marked = marked;
    this.kind = document.kind;
    this.#document = document;
    this.#storage = storage;
    this.#lastRead = lastRead;
    this.#expectRead = expectRead;
    this.identity = document.identity;
    this.#change = this.#describe(undefined);
    this.#snapshot = this.#makeSnapshot();
    document.subscribe(() => this.#publish());
  }
  getSnapshot(): DocumentSnapshot<unknown> { return this.#snapshot; }
  get editRevision(): number { return this.#document.editRevision; }
  subscribe(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  apply(command: unknown, options?: ApplyOptions): ApplyResult {
    if (!this.#kind.isCommand(command)) return { ok: false, rejection: { reason: "invalid", message: "This recovery document does not accept that edit." } };
    return (this.#document.apply as (command: never, options?: ApplyOptions) => ApplyResult)(command as never, options);
  }
  serialize(): Uint8Array { return this.#document.serialize(); }
  undo(editId?: string): HistoryResult {
    // The recovery marker is not a VS Code edit; it cannot be undone while the recovery choice is pending.
    if (this.#pending && this.#document.getSnapshot().edits.length <= (this.#marked ? 1 : 0)) return { ok: false, reason: "nothing-to-undo" };
    return this.#document.undo(editId);
  }
  redo(editId?: string): HistoryResult { return this.#document.redo(editId); }
  async save(reason?: HistoryReason, options?: SaveOptions): Promise<SaveResult> {
    if (!this.#pending) return this.#document.save(reason, options);
    this.#saveError = this.#failure();
    this.#publish();
    return { ok: false, failure: this.#saveError };
  }
  async checkExternal(): Promise<ExternalCheck> {
    if (!this.#pending) return this.#document.checkExternal();
    try {
      const read = await this.#storage.readProject(this.identity.projectId, this.identity.path);
      this.#observed = read.ok ? read.value.slice() : read.error.code === "not-found" ? null : undefined;
    } catch {
      this.#observed = undefined;
    }
    this.#change = this.#describe(this.#observed);
    this.#publish();
    return this.#observed === undefined ? "unknown" : "conflict";
  }
  restoreVersion(bytes: Uint8Array, label?: string): ApplyResult { return this.#document.restoreVersion(bytes, label); }
  resolveConflict(choice: "keep-local"): ConflictResult;
  resolveConflict(choice: ConflictChoice): ConflictResult | Promise<ConflictResult>;
  resolveConflict(choice: ConflictChoice): ConflictResult | Promise<ConflictResult> {
    if (!this.#pending) return this.#document.resolveConflict(choice);
    return { ok: false, reason: "cannot-reload", message: "Recovery requires a fresh disk check; use the editor's conflict controls." };
  }
  resolveRecovery(choice: ConflictChoice): Promise<ConflictResult> {
    const result = this.#resolution.then(() => this.#resolveRecovery(choice));
    this.#resolution = result.catch(() => undefined);
    return result;
  }
  async #resolveRecovery(choice: ConflictChoice): Promise<ConflictResult> {
    if (!this.#pending) return this.#document.resolveConflict(choice);
    if (this.#observed === undefined) {
      await this.checkExternal();
      return { ok: false, reason: "cannot-reload", message: this.#observed === undefined ? "The file still cannot be read; nothing was changed." : "The disk version is available now. Review it and choose again." };
    }
    if (choice === "reload") {
      // The recovered work is about to be discarded: keep it in history first, and stop if that fails (D12.10 item 5).
      const kept = await this.#storage.history?.keepBeforeWrite(this.identity.path, this.#document.serialize(), "before-conflict-resolution");
      if (kept !== undefined && !kept.ok) return { ok: false, reason: "cannot-reload", message: `Your recovered version could not be kept in history, so the disk version was not loaded: ${kept.message}` };
      const result = await this.#document.revert(this.#document.getSnapshot().edits.at(-1)?.editId ?? null);
      if (!result.ok) return { ok: false, reason: "cannot-reload", message: result.failure.message };
    } else {
      // Compare the exact bytes the model read with the version the user saw before accepting its conflict.
      const observed = this.#observed;
      this.#expectRead(observed);
      let checked: ExternalCheck;
      try {
        checked = await this.#document.checkExternal();
      } finally {
        this.#expectRead(undefined);
      }
      const read = this.#lastRead();
      const actual = read?.ok ? read.value : read?.error.code === "not-found" ? null : undefined;
      if (checked === "unknown" || actual === undefined || !sameContent(observed, actual)) {
        await this.checkExternal();
        return { ok: false, reason: "cannot-reload", message: "The disk version changed or could not be checked. Review it and choose again." };
      }
      if (this.#document.getSnapshot().conflict !== null) {
        const result = await this.#document.resolveConflict("keep-local");
        if (!result.ok) return result;
      }
      markRecoveredDocumentDirty(this.#document);
    }
    this.#pending = false;
    this.#saveError = null;
    this.#publish();
    return { ok: true };
  }
  async revert(expectedHead?: string | null): Promise<RevertResult> {
    const result = await this.#document.revert(expectedHead);
    if (result.ok) { this.#pending = false; this.#saveError = null; this.#publish(); }
    return result;
  }
  async revertReviewed(expectedHead: string, acceptedBuffer: Uint8Array, priorUnreceiptedBuffer: Uint8Array | null, isCurrent: () => boolean): Promise<RevertResult> {
    if (!(this.#document instanceof BinaryDocument)) return { ok: false, failure: { document: this.identity.path, kind: "changed", code: null, message: "This recovered document cannot safely discard reviewed curation." } };
    const result = await this.#document.revertReviewed(expectedHead, acceptedBuffer, priorUnreceiptedBuffer, isCurrent);
    if (result.ok) { this.#pending = false; this.#saveError = null; this.#publish(); }
    return result;
  }
  async saveReviewed(groupId: string, reviewedDisk: { readonly bytes: Uint8Array | null }, editId: string, hasReceipt: () => boolean): Promise<ReviewedSaveOutcome> {
    if (!(this.#document instanceof BinaryDocument)) return { saved: { ok: false, failure: { document: this.identity.path, kind: "write", code: null, message: "This recovered document cannot safely save reviewed curation." } }, retirement: null };
    const outcome = await this.#document.saveReviewed(groupId, reviewedDisk, editId, hasReceipt);
    if (outcome.saved.ok && hasReceipt()) {
      this.#pending = false;
      this.#saveError = null;
      this.#publish();
    }
    return outcome;
  }
  saveAs(storage: DocumentStorage, target: DocumentIdentity): Promise<SaveResult> {
    if (this.#pending && target.projectId === this.identity.projectId && target.key === this.identity.key) {
      this.#saveError = this.#failure();
      this.#publish();
      return Promise.resolve({ ok: false, failure: this.#saveError });
    }
    return this.#document.saveAs(storage, target);
  }
  #failure(): SaveFailure { return { document: this.identity.path, kind: "conflict", code: null, message: `${this.#change.message} Nothing was saved.` }; }
  #describe(bytes: Uint8Array | null | undefined): ExternalChange {
    return {
      document: this.identity.path,
      kind: bytes === null ? "deleted" : "changed",
      externalTitle: bytes instanceof Uint8Array ? this.#kind.summarise(bytes, this.identity.path) : null,
      message: bytes === undefined ? `${this.identity.path} was recovered without its original disk baseline. The disk version could not be checked; choose again to retry.` : `${this.identity.path} was recovered without its original disk baseline. Your recovered version and the version on disk are kept until you choose.`,
    };
  }
  #makeSnapshot(): DocumentSnapshot<unknown> {
    const snapshot = this.#document.getSnapshot();
    return this.#pending ? { ...snapshot, dirty: true, conflict: this.#change, saveError: this.#saveError } : snapshot;
  }
  #publish(): void {
    this.#snapshot = this.#makeSnapshot();
    for (const listener of [...this.#listeners]) { try { listener(); } catch { /* Other views still receive updates. */ } }
  }
}

function sameContent(a: Uint8Array | null, b: Uint8Array | null): boolean {
  return a === null || b === null ? a === b : a.length === b.length && a.every((byte, index) => byte === b[index]);
}
