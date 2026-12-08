import { utf8Encode } from "@tk-reawakened/core";
import { documentId, foldId } from "@tk-reawakened/native-data";
import { platformError, platformOk, type FileSystemService, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import type { AnyDocument } from "./kinds.ts";
import { listProjectAssetFiles } from "./project-file-inventory.ts";
import type { ProjectLayoutOwner } from "./reserved-folders.ts";
import type { DocumentWorkspace } from "./workspace.ts";

export interface CurationExternalDocument {
  readonly path: string;
  readonly text: string;
  readonly version: number;
  readonly instance: object;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly readOnly: boolean;
}
export interface TilesetCurationSessionOptions {
  readonly fs: FileSystemService;
  readonly projectId: string;
  readonly workspace: DocumentWorkspace;
  readonly owner: { readonly mainPath: string; readonly projectFolder: string };
  readonly resolveOwner: (path: string) => Promise<ProjectLayoutOwner | null>;
  /** Resolve a fresh inventory of paths in one host batch, preserving per-path nested ownership. */
  readonly resolveOwners?: (paths: readonly string[]) => Promise<CurationOwnerBatch>;
  readonly isCurrent: () => boolean;
  readonly externalDocuments: () => readonly CurationExternalDocument[];
}
export interface CurationOwnerBatch {
  readonly owners: ReadonlyMap<string, ProjectLayoutOwner | null>;
  /** Revalidates the exact owner inventory and Main bytes used by this batch. */
  readonly verify: () => Promise<string | null>;
}

export interface CurationProjectFile {
  readonly path: string;
  readonly bytes: Uint8Array | null;
  readonly savedBytes: Uint8Array | null;
  readonly origin: "saved" | "unsaved";
  readonly readProblem: string | null;
}
interface DocumentPin {
  readonly path: string;
  readonly instance: object;
  revision: number;
  readonly external: boolean;
}
export type CurationReadFs = Pick<FileSystemService, "read" | "list" | "readProject" | "listProject" | "readProjectBounded">;
export interface CurationProjectInputs {
  readonly files: ReadonlyMap<string, CurationProjectFile>;
  readonly paths: readonly string[];
  readonly complete: boolean;
  readonly problems: readonly string[];
  readonly signal: ReadSignal;
  readonly fs: CurationReadFs;
  savedRefusal(path: string, allowAcceptedSave?: boolean, allowAcceptedConflict?: boolean): string | null;
  isCurrent(): boolean;
  accepted(path: string, instance: object, beforeRevision: number, acceptedRevision: number): boolean;
  verify(completed: ReadonlyMap<string, Uint8Array | null>): Promise<string | null>;
}
export const curationPathKey = (path: string): string => path === "" ? "" : foldId(documentId(path));
export const sameCurationBytes = (left: Uint8Array | null, right: Uint8Array | null): boolean =>
  left === null || right === null ? left === right : left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);

/** Keep persisted consumers visible even when an authoritative buffer removes their references. */
export function curationSnapshots(inputs: CurationProjectInputs): readonly Pick<CurationProjectFile, "path" | "bytes" | "origin" | "readProblem">[] {
  const snapshots: Pick<CurationProjectFile, "path" | "bytes" | "origin" | "readProblem">[] = [];
  for (const file of inputs.files.values()) {
    if (file.origin === "unsaved" && file.savedBytes !== null) snapshots.push({ path: file.path, bytes: file.savedBytes, origin: "saved", readProblem: null });
    snapshots.push(file);
  }
  return snapshots;
}
const REVIEW_FILE = /\.(?:gam|brd|tbm|tan|anm|tst|iso|gph|tkr[a-z0-9]+)$/i;
const NATIVE_FILE = /\.tkr[a-z0-9]+$/i;
const NATIVE_LIMIT = 4 * 1024 * 1024;
const LEGACY_LIMIT = 128 * 1024 * 1024;
const owns = (options: TilesetCurationSessionOptions, owner: ProjectLayoutOwner | null): boolean =>
  owner !== null && owner.mainPath === options.owner.mainPath && owner.layout.projectFolder === options.owner.projectFolder;

/** Ordinary curation snapshots can use a metadata-guarded whole-file transfer; this is not a managed artwork read. */
async function readOrdinaryProjectFile(storage: FileSystemService, projectId: string, path: string, limit: number, signal: ReadSignal): Promise<PlatformResult<Uint8Array>> {
  const cancelled = () => platformError("unavailable", `${path}: Curation read was cancelled.`);
  const tooLarge = () => platformError("io-error", `${path} exceeds the ${limit}-byte curation read limit.`);
  if (signal.aborted) return cancelled();
  const stat = await storage.statProject(projectId, path);
  if (signal.aborted) return cancelled();
  if (!stat.ok) return stat;
  if (stat.value.kind !== "file") return platformError(stat.value.kind === "directory" ? "is-a-directory" : "unavailable", `${path}: Curation requires a regular project file.`);
  if (!Number.isSafeInteger(stat.value.size) || stat.value.size < 0) return platformError("io-error", `${path}: The project file size is invalid.`);
  if (stat.value.size > limit) return tooLarge();
  const read = await storage.readProject(projectId, path);
  if (signal.aborted) return cancelled();
  if (!read.ok) return read;
  if (read.value.byteLength > limit) return tooLarge();
  if (read.value.byteLength !== stat.value.size) return platformError("io-error", `${path}: The project file changed size while reading.`);
  return read;
}

/** Capture the existing project inventory and authoritative buffers, with monotonic instance/version pins. */
export async function captureCurationProject(options: TilesetCurationSessionOptions, signal: ReadSignal): Promise<CurationProjectInputs> {
  const { fs: storage, projectId, workspace } = options;
  const active = (): boolean => !signal.aborted && options.isCurrent();
  const requireActive = (): void => { if (!active()) throw new Error("The curation project or view is no longer current."); };
  const resolveOwners = async (paths: readonly string[]): Promise<CurationOwnerBatch> => {
    const unique = new Map<string, string>();
    for (const path of paths) if (!unique.has(curationPathKey(path))) unique.set(curationPathKey(path), path);
    const requested = [...unique.values()];
    if (options.resolveOwners !== undefined) {
      const batch = await options.resolveOwners(requested);
      const owners = new Map<string, ProjectLayoutOwner | null>();
      for (const path of requested) {
        if (!batch.owners.has(path)) throw new Error(`The curation owner batch omitted ${path}.`);
        owners.set(curationPathKey(path), batch.owners.get(path)!);
      }
      return { owners, verify: batch.verify };
    }
    const owners = new Map<string, ProjectLayoutOwner | null>();
    for (const path of requested) {
      requireActive();
      owners.set(curationPathKey(path), await options.resolveOwner(path));
    }
    return { owners, verify: async () => null };
  };
  const openDocuments = (): Map<string, AnyDocument> => new Map(workspace.documents().map((document) => [curationPathKey(document.identity.path), document]));
  const externalDocuments = (): Map<string, CurationExternalDocument> => new Map(options.externalDocuments().map((document) => [curationPathKey(document.path), document]));
  const documents = openDocuments();
  const external = externalDocuments();
  const inventory = async (extraPaths: readonly string[] = []) => {
    const result = await listProjectAssetFiles({ fs: storage, projectId, projectFolder: options.owner.projectFolder, signal, accept: () => true });
    const candidates = [...(result.ok ? result.paths : []), ...extraPaths, options.owner.mainPath];
    const ownerBatch = await resolveOwners(candidates);
    requireActive();
    return {
      ok: result.ok,
      message: result.ok ? null : result.message,
      paths: result.ok ? result.paths.filter((path) => owns(options, ownerBatch.owners.get(curationPathKey(path)) ?? null)) : [],
      extraPaths: extraPaths.filter((path) => owns(options, ownerBatch.owners.get(curationPathKey(path)) ?? null)),
      mainOwner: ownerBatch.owners.get(curationPathKey(options.owner.mainPath)) ?? null,
      verifyOwners: ownerBatch.verify,
    };
  };
  const listed = await inventory([...documents.values()].map((document) => document.identity.path).concat([...external.values()].map((document) => document.path)));
  requireActive();
  const expectedOpenOwnerPaths = new Set(listed.extraPaths.filter((path) => REVIEW_FILE.test(path)).map(curationPathKey));
  const paths = listed.ok ? [...listed.paths] : [];
  const pathKeys = new Set(paths.map(curationPathKey));
  for (const path of listed.extraPaths) {
    const key = curationPathKey(path);
    if (!pathKeys.has(key)) {
      paths.push(path);
      pathKeys.add(key);
    }
  }
  if (!pathKeys.has(curationPathKey(options.owner.mainPath))) paths.push(options.owner.mainPath);
  paths.sort();
  const problems: string[] = listed.ok ? [] : [listed.message!];
  const files = new Map<string, CurationProjectFile>();
  const pins = new Map<string, DocumentPin>();
  const reads = new Map<string, { readonly path: string; readonly bytes: Uint8Array; readonly limit: number; readonly strict: boolean }>();
  const failedReads = new Map<string, { readonly path: string; readonly code: string; readonly limit: number }>();
  for (const path of paths) {
    requireActive();
    const key = curationPathKey(path);
    if (!REVIEW_FILE.test(path)) {
      files.set(key, { path, bytes: null, savedBytes: null, origin: "saved", readProblem: null });
      continue;
    }
    const limit = NATIVE_FILE.test(path) ? NATIVE_LIMIT : LEGACY_LIMIT;
    const result = await readOrdinaryProjectFile(storage, projectId, path, limit, signal);
    requireActive();
    const savedBytes = result.ok ? result.value : null;
    const readProblem = result.ok ? null : result.error.code === "not-found" && (documents.has(key) || external.has(key)) ? null : result.error.message;
    const document = documents.get(key);
    const text = external.get(key);
    if (document !== undefined && text !== undefined) problems.push(`${path} has two authoritative open buffers; close one before reviewing curation.`);
    let bytes = savedBytes;
    let origin: "saved" | "unsaved" = "saved";
    if (document !== undefined) {
      const snapshot = document.getSnapshot();
      pins.set(key, { path: document.identity.path, instance: document, revision: document.editRevision, external: false });
      bytes = document.serialize();
      if (snapshot.dirty || !sameCurationBytes(bytes, savedBytes)) origin = "unsaved";
    } else if (text !== undefined) {
      pins.set(key, { path: text.path, instance: text.instance, revision: text.version, external: true });
      bytes = utf8Encode(text.text);
      if (text.dirty || !sameCurationBytes(bytes, savedBytes)) origin = "unsaved";
    }
    files.set(key, { path, bytes, savedBytes, origin, readProblem });
    if (result.ok) reads.set(key, { path, bytes: result.value, limit, strict: false });
    else failedReads.set(key, { path, code: result.error.code, limit });
  }
  const pinnedOpen = (key: string, pin: DocumentPin, currentDocuments: ReadonlyMap<string, AnyDocument>, currentExternal: ReadonlyMap<string, CurationExternalDocument>): boolean => {
    if (pin.external) {
      const current = currentExternal.get(key);
      return current !== undefined && current.instance === pin.instance && current.version === pin.revision && current.path === pin.path;
    }
    const current = currentDocuments.get(key);
    if (current !== pin.instance || current.editRevision !== pin.revision || current.identity.path !== pin.path) return false;
    const pending = workspace.pendingEdits(current);
    return !pending.busy() && !pending.holdsDraft();
  };
  const mayBelongToOwner = (path: string): boolean => {
    const key = curationPathKey(path);
    const root = curationPathKey(options.owner.projectFolder);
    return key === curationPathKey(options.owner.mainPath) || root === "" || key.startsWith(`${root}/`);
  };
  const isCurrent = (): boolean => {
    if (!active()) return false;
    const currentDocuments = openDocuments();
    const currentExternal = externalDocuments();
    for (const [key, pin] of pins) if (!pinnedOpen(key, pin, currentDocuments, currentExternal)) return false;
    for (const [key, document] of currentDocuments) if (!documents.has(key) && REVIEW_FILE.test(document.identity.path) && mayBelongToOwner(document.identity.path)) return false;
    for (const [key, document] of currentExternal) if (!external.has(key) && REVIEW_FILE.test(document.path) && mayBelongToOwner(document.path)) return false;
    return true;
  };
  const savedRefusal = (path: string, allowAcceptedSave = false, allowAcceptedConflict = false): string | null => {
    const key = curationPathKey(path);
    const document = openDocuments().get(key);
    if (document !== undefined) {
      const snapshot = document.getSnapshot();
      const edits = workspace.pendingEdits(document);
      const pending = workspace.curationPending(path);
      const pendingMatchesPath = pending !== null && curationPathKey(pending.path) === key;
      const pin = pins.get(key);
      const acceptedHead = allowAcceptedSave && pendingMatchesPath
        && pending.acceptedRevision === document.editRevision
        && snapshot.edits.at(-1)?.editId === pending.acceptedEditId
        && pin !== undefined && !pin.external && pin.instance === document
        && pin.revision === pending.acceptedRevision;
      if (snapshot.readOnly !== null) return `${path} is read-only.`;
      if (edits.busy()) return `${path} is still saving or settling an edit.`;
      if (snapshot.saving && !acceptedHead) return `${path} is still saving or settling an edit.`;
      if (snapshot.conflict !== null && !(allowAcceptedConflict && acceptedHead)) return `Resolve the external conflict in ${path} first.`;
      // An accepted-but-unsaved replacement is reviewable current content: fresh review captures the current revision
      // and exact bytes, and confirmation must still pass the receiving Save authority. A drifted revision or history
      // (a newer edit, or an edit followed by Undo) must not trap the buffer behind a Save or discard it cannot use.
      if ((snapshot.dirty && !acceptedHead && !pendingMatchesPath) || edits.holdsDraft()) return `Save or discard the pending edits in ${path} first.`;
    }
    const text = externalDocuments().get(key);
    if (text !== undefined) return `Close the host text editor for ${path} before structurally curating it; its buffer cannot accept this exact-byte history transition.`;
    const file = files.get(key);
    return file?.readProblem === null || file === undefined ? null : `${path}: ${file.readProblem}`;
  };
  // Extra artwork reads become review inputs too. Ordinary reads never grant strict managed-artwork capability.
  const fs: CurationReadFs = {
    list: (path) => storage.listProject(projectId, path),
    listProject: (requested, path) => requested === projectId ? storage.listProject(requested, path) : Promise.resolve(platformError("unavailable", "A curation review cannot list another project.")),
    read: (path) => fs.readProject(projectId, path),
    async readProject(requested, path) {
      if (requested !== projectId || !isCurrent()) return platformError("unavailable", "The curation input review is no longer current.");
      const key = curationPathKey(path);
      const file = files.get(key);
      if (file === undefined) return platformError("not-found", `${path} is outside the captured owning-game inventory.`);
      if (file.readProblem !== null) return platformError("io-error", file.readProblem);
      const cached = file.bytes ?? reads.get(key)?.bytes;
      if (cached !== undefined) return cached.byteLength <= LEGACY_LIMIT ? platformOk(cached) : platformError("io-error", `${path} exceeds the ${LEGACY_LIMIT}-byte curation read limit.`);
      const result = await readOrdinaryProjectFile(storage, projectId, file.path, LEGACY_LIMIT, signal);
      if (!result.ok) return result;
      if (!isCurrent()) return platformError("unavailable", "The curation input review is no longer current.");
      const pinned = reads.get(key);
      if (pinned === undefined) reads.set(key, { path: file.path, bytes: result.value, limit: LEGACY_LIMIT, strict: false });
      else if (!sameCurationBytes(result.value, pinned.bytes)) return platformError("io-error", `${file.path} changed since the curation input was read.`);
      return result;
    },
    async readProjectBounded(requested, path, limit, readSignal) {
      if (requested !== projectId || readSignal.aborted || !isCurrent()) return platformError("unavailable", "The curation input review is no longer current.");
      const key = curationPathKey(path);
      let file = files.get(key);
      if (file === undefined && options.owner.projectFolder !== "" && /^\.tkr-artwork-pixels\/[a-f0-9]{64}\.png$/.test(path)) {
        file = { path, bytes: null, savedBytes: null, origin: "saved", readProblem: null };
      }
      if (file === undefined) return platformError("not-found", `${path} is outside the captured owning-game inventory.`);
      if (file.readProblem !== null) return platformError("io-error", file.readProblem);
      const pinned = reads.get(key);
      if (pinned?.strict === true) return pinned.bytes.byteLength <= limit ? platformOk(pinned.bytes) : platformError("invalid-request", `${path} exceeds its read limit.`);
      const result = await storage.readProjectBounded(projectId, file.path, limit, readSignal);
      if (readSignal.aborted || !isCurrent()) return platformError("unavailable", "The curation input review is no longer current.");
      if (result.ok) {
        const latest = reads.get(key);
        if (latest !== undefined && !sameCurationBytes(result.value, latest.bytes)) return platformError("io-error", `${file.path} changed since the curation input was read.`);
        reads.set(key, { path: file.path, bytes: result.value, limit, strict: true });
      }
      return result;
    },
  };
  return {
    files, paths, complete: listed.ok, problems, signal, fs, savedRefusal, isCurrent,
    accepted(path, instance, beforeRevision, acceptedRevision) {
      const pin = pins.get(curationPathKey(path));
      if (pin === undefined || pin.external || pin.instance !== instance || pin.revision !== beforeRevision || acceptedRevision !== beforeRevision + 1) return false;
      pin.revision = acceptedRevision;
      return isCurrent();
    },
    async verify(completed) {
      if (!isCurrent()) return "An input document changed, closed or reopened. Review the curation again.";
      const currentOpenPaths = [
        ...[...openDocuments().values()].map((document) => document.identity.path),
        ...[...externalDocuments().values()].map((document) => document.path),
      ];
      const current = await inventory(currentOpenPaths);
      if (!current.ok) return current.message!;
      if (!owns(options, current.mainOwner)) return "The original declared game or its asset folder changed. Review from that game again.";
      const currentOpenOwnerPaths = new Set(current.extraPaths.filter((path) => REVIEW_FILE.test(path)).map(curationPathKey));
      if (expectedOpenOwnerPaths.size !== currentOpenOwnerPaths.size || [...expectedOpenOwnerPaths].some((path) => !currentOpenOwnerPaths.has(path))) {
        return "Open consumer ownership changed since review. Review again.";
      }
      const expected = new Set(listed.ok ? listed.paths : []);
      for (const [path, bytes] of completed) {
        if (bytes === null) expected.delete(path);
        else expected.add(path);
      }
      const currentPaths = new Set(current.paths);
      if (expected.size !== currentPaths.size || [...expected].some((path) => !currentPaths.has(path))) return "The project inventory changed. Review new, removed or renamed paths before publishing.";
      const completedByKey = new Map([...completed].map(([path, bytes]) => [curationPathKey(path), bytes]));
      for (const [key, failed] of failedReads) {
        if (completedByKey.has(key)) continue;
        const result = await readOrdinaryProjectFile(storage, projectId, failed.path, failed.limit, signal);
        if (result.ok || result.error.code !== failed.code) return `${failed.path} changed its read/absence state since review.`;
      }
      for (const [key, read] of reads) {
        const expectedBytes = completedByKey.has(key) ? completedByKey.get(key)! : read.bytes;
        const limit = Math.max(read.limit, expectedBytes?.byteLength ?? 0);
        const result = read.strict
          ? await storage.readProjectBounded(projectId, read.path, limit, signal)
          : await readOrdinaryProjectFile(storage, projectId, read.path, limit, signal);
        if (expectedBytes === null) {
          if (result.ok || result.error.code !== "not-found") return `${read.path} no longer matches its reviewed deletion receipt.`;
        } else if (!result.ok || !sameCurationBytes(result.value, expectedBytes)) return `${read.path} changed since review.`;
      }
      for (const [path, bytes] of completed) {
        if (reads.has(curationPathKey(path))) continue;
        const result = await readOrdinaryProjectFile(storage, projectId, path, Math.max(LEGACY_LIMIT, bytes?.byteLength ?? 0), signal);
        if (bytes === null ? result.ok || result.error.code !== "not-found" : !result.ok || !sameCurationBytes(bytes, result.value)) return `${path} no longer matches its completed write receipt.`;
      }
      const ownerError = await current.verifyOwners();
      if (ownerError !== null) return ownerError;
      return isCurrent() ? null : "An input changed while its review was being checked.";
    },
  };
}
/** Overlay proposed bytes for existing native providers; it never writes or hides unrelated directory entries. */
export function curationOverlayFs(base: CurationReadFs, projectId: string, changes: ReadonlyMap<string, { readonly path: string; readonly bytes: Uint8Array | null }>, signal: ReadSignal): CurationReadFs {
  const read = async (requested: string, path: string) => {
    if (requested !== projectId) return platformError("unavailable", "A curation draft cannot read another project.");
    if (signal.aborted) return platformError("unavailable", "Curation preparation was cancelled.");
    const change = changes.get(curationPathKey(path));
    if (change === undefined) return base.readProject(requested, path);
    if (change.bytes === null) return platformError("not-found", `${path} is removed in this draft.`);
    return change.bytes.byteLength <= LEGACY_LIMIT ? platformOk(change.bytes) : platformError("invalid-request", `${path} exceeds its read limit.`);
  };
  const fs: CurationReadFs = {
    read: (path) => read(projectId, path),
    readProject: read,
    async readProjectBounded(requested, path, limit, readSignal) {
      if (requested !== projectId || signal.aborted || readSignal.aborted) return platformError("unavailable", "The curation draft is no longer current for this project.");
      // Brush preparation reads proposed palette/tile documents from the overlay. It must still use the host's
      // strict reader for managed artwork manifests, pixel payloads and recipe rasters.
      const change = /\.(?:tkrtst|tkrtle)$/i.test(path) ? changes.get(curationPathKey(path)) : undefined;
      if (change === undefined) return base.readProjectBounded(requested, path, limit, readSignal);
      if (change.bytes === null) return platformError("not-found", `${path} is removed in this draft.`);
      return change.bytes.byteLength <= limit ? platformOk(change.bytes) : platformError("invalid-request", `${path} exceeds its read limit.`);
    },
    list: (path) => fs.listProject(projectId, path),
    async listProject(requested, folder) {
      if (requested !== projectId) return platformError("unavailable", "A curation draft cannot list another project.");
      const result = await base.listProject(requested, folder);
      if (!result.ok) return result;
      const entries = new Map(result.value.map((entry) => [curationPathKey(entry.name), entry]));
      for (const { path, bytes } of changes.values()) {
        const slash = path.lastIndexOf("/");
        if (curationPathKey(slash < 0 ? "" : path.slice(0, slash)) !== curationPathKey(folder)) continue;
        const name = path.slice(slash + 1);
        if (bytes === null) entries.delete(curationPathKey(name));
        else entries.set(curationPathKey(name), { name, kind: "file" });
      }
      return platformOk([...entries.values()]);
    },
  };
  return fs;
}
