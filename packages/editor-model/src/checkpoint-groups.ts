import { foldPath, readTileset, utf8Decode, utf8Encode, writeTileset } from "@tk-reawakened/core";
import { platformError, platformOk, type FileSystemService, type PlatformError, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";
import { withSceneBuildProjectWrite } from "./scene-build-ownership.ts";
import type { AcceptedRevisionEvidence, HistoryWriteContext } from "./document-history.ts";
import { DEFAULT_HISTORY_POLICY } from "./history-policy.ts";
type RetainedSlots = readonly [first: number, last: number];

/** docs/spec/editor-animation-authoring.md#persistent-checkpoint-groups */
export interface CheckpointFile {
  path: string;
  before: string | null;
  after: string | null;
  status: "pending" | "writing" | "written" | "failed" | "already-as-wanted" | "kept-uncertain" | "kept-changed" | "uncovered";
  /** True only after this operation durably changed its target; unchanged prerequisites never carry a write receipt. */
  writeReceipt: boolean;
  message: string | null;
  /** Files that must already be at their recorded after-version before this file is safe to write. */
  dependsOn?: string[];
  /** Newer one-based tile slots kept when older pixels are restored. */
  retainedSlots?: RetainedSlots;
}
export interface CheckpointUncovered { readonly path: string; readonly reason: "type" | "size"; readonly size: number }
export interface CheckpointGroup {
  schema: 1 | 2 | 3 | 4;
  /** Legacy schema 1/2 manifests decode as replacement mode. */
  writeMode: "replace" | "create-only";
  /** Domain authority required when recovering policy-bound creation groups. */
  creationPolicy: CheckpointCreationPolicy | null;
  id: string;
  reason: "before-wizard" | "before-script" | "before-restore" | "before-curation" | "named";
  time: string;
  name: string | null;
  restores: string | null;
  files: CheckpointFile[];
  uncovered: CheckpointUncovered[];
  curationOwner: CurationOwner | null;
  curationPurpose: CurationPurpose | null;
}
/** A failed preparation can still leave a durable, non-publishable checkpoint for fresh review. */
export type CurationPrepareResult =
  | { readonly ok: true; readonly value: CheckpointGroup }
  | { readonly ok: false; readonly error: PlatformError; readonly capturedGroup: CheckpointGroup | null };
export interface CurationOwner {
  readonly mainPath: string;
  readonly projectFolder: string;
}
export type CurationPurpose = "initial" | "remaining" | "inverse";
export interface CurationPublicationAuthority {
  readonly reviewId: string;
  readonly purpose: CurationPurpose;
  readonly restores: string | null;
  /** Reviewed existing prerequisites to verify on disk without writing or retiring their Undo history. */
  readonly unchangedPrerequisites: readonly string[];
  readonly isCurrent: () => boolean;
  /** Revalidates the original owner, inventory, and reviewed current versions/receipts. */
  readonly validate: (group: CheckpointGroup | null, pending: readonly CheckpointTarget[]) => Promise<string | null>;
  /** Rechecks target ownership and open-document eligibility at each receiving boundary. */
  readonly guard: (path: string, before: Uint8Array | null, after: Uint8Array | null) => Promise<string | null>;
  /** Advance authority only for this exact accepted replacement or its verified saved-Undo retirement. */
  readonly onAccepted: ((
    path: string, before: Uint8Array | null, accepted: Uint8Array | null, evidence: AcceptedRevisionEvidence | null,
  ) => Promise<void> | void) | null;
}
export interface CurationProtection {
  readonly protected: true;
  readonly reason: "curation-review-required";
  readonly groups: readonly { readonly id: string; readonly owner: CurationOwner }[];
}
/** A directory entry that cannot supply trustworthy group metadata. Never usable for retry or restore. */
export interface CheckpointProblem {
  readonly id: string;
  readonly path: string;
  readonly error: string;
  readonly deletable: boolean;
}
export type CheckpointEntry = CheckpointGroup | CheckpointProblem;
export type CheckpointCreationPolicy = "native-region-brush";
export interface CheckpointCreationAuthority {
  readonly guard: (path: string, bytes: Uint8Array) => Promise<string | null>;
  readonly isCurrent: (() => boolean) | null;
}
export interface CheckpointTarget { readonly path: string; readonly bytes: Uint8Array | null; readonly expectedBefore?: Uint8Array | null; readonly dependsOn?: readonly string[] }
export interface CurationCheckpointTarget extends CheckpointTarget {
  /** Persisted bytes shown as Before, distinct from an accepted unsaved buffer used for receiving checks. */
  readonly checkpointBefore: Uint8Array | null;
}
export interface CheckpointEnvironment {
  readonly fs: FileSystemService;
  /** Optional history location; project paths still use `fs`, only `.tkr-history` is written here. */
  readonly storage?: Pick<FileSystemService, "read" | "write" | "createFolder" | "list" | "delete">;
  readonly projectId: string;
  readonly hash: (bytes: Uint8Array) => Promise<string>;
  readonly newId: () => string;
  readonly time: () => string;
  /** Refuse unsafe open-document replacement/removal. Called before capture and again before every target write. */
  readonly guard: (path: string, removing: boolean, intended?: Uint8Array | null, context?: { readonly discardHistory?: boolean; readonly curation?: { readonly expectedBuffer: Uint8Array | null } }) => Promise<string | null>;
  readonly consent: (paths: readonly string[], purpose?: "reviewed-scripts") => Promise<boolean>;
  /** Read authoritative open-document state instead of stale bytes on disk. */
  readonly current?: (path: string) => Promise<Uint8Array | null>;
  /** A host may route an authoritative open document through accepted edits and normal save. */
  readonly write?: (path: string, bytes: Uint8Array | null, context: HistoryWriteContext) => Promise<PlatformResult<void>>;
  /** Rebuild current source/output authority before retrying policy-bound creation groups. */
  readonly revalidateCreation?: (
    policy: CheckpointCreationPolicy,
    targets: readonly CheckpointTarget[],
  ) => Promise<CheckpointCreationAuthority | null>;
  /** Existing per-file history limit; required curation snapshots never become uncovered. */
  readonly maxCurationFileBytes?: () => number;
  /** Optional receiving-boundary exclusive writer; null means the provider is non-atomic. */
  readonly writeExclusive?: (path: string, bytes: Uint8Array) => Promise<PlatformResult<void>> | null;
}
const ROOT = ".tkr-history";
const CURATION_PROTECTION = `${ROOT}/curation-protection.json`;
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-zA-Z0-9-]+$/;
const checkpointRecord = (group: CheckpointGroup):
  | Omit<CheckpointGroup, "writeMode" | "creationPolicy" | "curationOwner" | "curationPurpose">
  | Omit<CheckpointGroup, "curationOwner" | "curationPurpose">
  | CheckpointGroup => {
  if (group.schema === 4) return group;
  const { curationOwner, curationPurpose, ...withoutCuration } = group;
  void curationOwner;
  void curationPurpose;
  if (group.schema === 3) return withoutCuration as Omit<CheckpointGroup, "curationOwner" | "curationPurpose">;
  const { writeMode, creationPolicy, ...legacy } = withoutCuration;
  void writeMode;
  void creationPolicy;
  return legacy as Omit<CheckpointGroup, "writeMode" | "creationPolicy" | "curationOwner" | "curationPurpose">;
};
const neverAbortedRead: ReadSignal = {
  aborted: false,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
function validPath(path: string): boolean {
  return path.length > 0 && !/[\\\u0000-\u001f:]/.test(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== "..") && foldPath(path.split("/")[0]!) !== ROOT;
}

class CheckpointPathConflict extends Error {}

/** Resolve each segment without following links; a missing suffix keeps its proposed spelling. */
export async function checkpointFilePath(list: FileSystemService["list"], path: string): Promise<string> {
  if (!validPath(path)) throw new CheckpointPathConflict(`Invalid checkpoint destination: ${path}`);
  let parent = "";
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i++) {
    const listed = await list(parent);
    if (!listed.ok) {
      if (listed.error.code !== "not-found") throw new Error(listed.error.message);
      return [parent, ...parts.slice(i)].filter(Boolean).join("/");
    }
    const matches = listed.value.filter((entry) => foldPath(entry.name) === foldPath(parts[i]!));
    if (matches.length > 1) throw new CheckpointPathConflict(`${path} has entries that differ only in case; it is ambiguous.`);
    const found = matches[0];
    if (found?.kind === "link") throw new CheckpointPathConflict(`${path} crosses a symbolic link at ${found.name}; it was not changed.`);
    if (found !== undefined && (i < parts.length - 1 ? found.kind !== "directory" : found.kind !== "file")) {
      throw new CheckpointPathConflict(`File/directory collision at ${path}.`);
    }
    parent = [parent, found?.name ?? parts[i]!].filter(Boolean).join("/");
  }
  return parent;
}

type RestoreNoOp = { readonly status: "failed" | "kept-changed" | "kept-uncertain" | "already-as-wanted"; readonly message: string };
type CheckpointReceipt = { readonly before: Uint8Array | null; readonly after: Uint8Array | null };
type CaptureTarget = CheckpointTarget | CurationCheckpointTarget | { readonly path: string; readonly noOp: RestoreNoOp; readonly dependsOn?: readonly string[]; readonly receipt?: CheckpointReceipt };
const noOp = (path: string, status: RestoreNoOp["status"], message: string, dependsOn?: readonly string[], receipt?: CheckpointReceipt): CaptureTarget => ({
  path,
  noOp: { status, message },
  ...(dependsOn === undefined ? {} : { dependsOn }),
  ...(receipt === undefined ? {} : { receipt }),
});
interface RestoreOptions {
  readonly only?: readonly string[];
  readonly deleteUncertain?: readonly string[];
  readonly confirmBefore?: (paths: readonly string[]) => Promise<ReadonlyMap<string, Uint8Array | null> | null>;
}
const spellingChanged = (path: string, actual: string): string =>
  `${path} has a different stored spelling (${actual}); it was not changed.`;

function notRestored(file: CheckpointFile): boolean {
  return file.status === "kept-changed" || file.status === "kept-uncertain" || file.status === "already-as-wanted"
    || (file.status === "failed" && file.before === null && file.after === null);
}

function reversalRefusal(file: CheckpointFile): string | null {
  if (file.status === "written") return null;
  return file.status === "kept-changed" || file.status === "kept-uncertain"
    ? file.message ?? "No change to reverse for this path."
    : "The previous restore did not record a successful write for this file; it was not reversed.";
}

async function pathConflict(canonical: (path: string) => Promise<string>, path: string): Promise<string | null> {
  try {
    const resolved = await canonical(path);
    return resolved === path ? null : spellingChanged(path, resolved);
  } catch (error) {
    if (error instanceof CheckpointPathConflict) return error.message;
    throw error;
  }
}
function unwrap<T>(result: PlatformResult<T>): T { if (!result.ok) throw new Error(result.error.message); return result.value; }
function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.byteLength !== b.byteLength) return false;
  for (let index = 0; index < a.byteLength; index++) if (a[index] !== b[index]) return false;
  return true;
}

const isTileset = (path: string): boolean => /\.tst$/i.test(path);
const describesSlots = (value: unknown): value is RetainedSlots =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger)
  && value[0] >= 1 && value[1] >= value[0] && value[1] <= 32_767;
const keptSlots = ([first, last]: RetainedSlots): string =>
  `Kept saved tile ${first === last ? `slot ${first}` : `slots ${first}–${last}`}.`;

function savedTileset(path: string, bytes: Uint8Array | null) {
  const result = bytes === null ? null : readTileset(bytes, path);
  return result?.ok ? result.value : null;
}

/** A checkpoint cannot know which other project files refer to these slot numbers. */
function protectSavedSlots(path: string, saved: Uint8Array | null, wanted: Uint8Array | null, layoutOnly: boolean):
  | { readonly keep: RestoreNoOp }
  | { readonly bytes: Uint8Array; readonly retained: RetainedSlots }
  | null {
  const current = savedTileset(path, saved);
  if (current === null || current.tiles.length === 0) return null;
  const prior = savedTileset(path, wanted);
  if (layoutOnly) {
    const last = current.tiles.length;
    const priorCount = prior?.tiles.length ?? 0;
    const first = priorCount < last ? priorCount + 1 : 1;
    return { keep: { status: "already-as-wanted", message: keptSlots([first, last]) } };
  }
  if (prior !== null && prior.tiles.length >= current.tiles.length) return null;
  const last = current.tiles.length;
  if (prior === null) {
    return { keep: { status: "kept-changed", message: `${keptSlots([1, last])} Restoring this version would remove the tileset or make its slots unreadable.` } };
  }
  if (prior.detail.code !== current.detail.code || prior.version !== current.version) {
    return { keep: { status: "kept-changed", message: `${keptSlots([1, last])} The older pixels use a different tileset format.` } };
  }
  const retained: RetainedSlots = [prior.tiles.length + 1, last];
  const encoded = writeTileset({ ...prior, tiles: [...prior.tiles, ...current.tiles.slice(prior.tiles.length)] });
  if (!encoded.ok) throw new Error(encoded.error.message);
  const bytes = encoded.value;
  return sameBytes(bytes, saved)
    ? { keep: { status: "already-as-wanted", message: keptSlots(retained) } }
    : { bytes, retained };
}
function requireCurrentProject(isCurrent: (() => boolean) | null | undefined): void {
  if (isCurrent?.() === false) throw new Error("The selected project changed; no further files were written.");
}

const projectOperations = new WeakMap<FileSystemService, Map<string, Promise<void>>>();
const progressSequences = new WeakMap<FileSystemService, Map<string, bigint>>();
const fileIndices = new WeakMap<CheckpointGroup, Map<string, number>>();
function fileIndexByPath(group: CheckpointGroup): Map<string, number> {
  let indices = fileIndices.get(group);
  if (indices === undefined) {
    indices = new Map(group.files.map((file, index) => [foldPath(file.path), index]));
    fileIndices.set(group, indices);
  }
  return indices;
}

/** Whole-byte, SHA-256 deduplicated groups. No retention policy and no atomic rollback promise. */
export function createCheckpointGroups(env: CheckpointEnvironment) {
  const { fs, projectId } = env;
  const history = env.storage ?? {
    read: (path: string) => fs.readProject(projectId, path),
    write: (path: string, bytes: Uint8Array) => fs.writeProject(projectId, path, bytes),
    createFolder: (path: string) => fs.createFolder(path),
    list: (path: string) => fs.listProject(projectId, path),
    delete: (path: string) => fs.deleteProject(projectId, path),
  };
  const nextSequences = progressSequences.get(fs) ?? new Map<string, bigint>();
  progressSequences.set(fs, nextSequences);
  interface CachedRegisterGroup {
    readonly manifestBytes: Uint8Array;
    readonly capturedFiles: CheckpointFile[];
    readonly capturedIndices: Map<string, number>;
    readonly group: CheckpointGroup;
    readonly appliedNames: Set<string>;
    readonly maxSequence: bigint;
  }
  const registerCache = new Map<string, CachedRegisterGroup>();
  const ensureHistory = async (path: string): Promise<void> => { unwrap(await history.createFolder(path)); };
  const captureManifest = async (group: CheckpointGroup, isCurrent?: (() => boolean) | null): Promise<void> => {
    requireCurrentProject(isCurrent);
    await ensureHistory(`${ROOT}/groups`);
    requireCurrentProject(isCurrent);
    unwrap(await history.write(manifestPath(group.id), utf8Encode(JSON.stringify(checkpointRecord(group)))));
  };
  const persist = async (group: CheckpointGroup, changed: CheckpointFile): Promise<bigint> => {
    const directory = `${ROOT}/progress/${group.id}`;
    const sequenceKey = JSON.stringify([projectId, group.id]);
    await ensureHistory(directory);
    let next = nextSequences.get(sequenceKey);
    if (next === undefined) {
      const entries = await history.list(directory);
      if (!entries.ok && entries.error.code !== "not-found") throw new Error(entries.error.message);
      const numbers = entries.ok
        ? entries.value.filter((entry) => entry.kind === "file" && /^\d+\.json$/.test(entry.name))
          .map((entry) => BigInt(entry.name.slice(0, -5)))
        : [];
      next = numbers.reduce((largest, value) => value > largest ? value : largest, 0n) + 1n;
    }
    const record = {
      recordType: "file-progress",
      version: 1,
      id: group.id,
      schema: group.schema,
      writeMode: group.writeMode,
      creationPolicy: group.creationPolicy,
      file: changed,
    };
    // Advance before awaiting: a provider may persist the append and still report failure.
    nextSequences.set(sequenceKey, next + 1n);
    unwrap(await history.write(`${directory}/${next}.json`, utf8Encode(JSON.stringify(record))));
    return next;
  };
  const store = async (bytes: Uint8Array, isCurrent?: (() => boolean) | null): Promise<string> => {
    const key = await hash(bytes);
    requireCurrentProject(isCurrent);
    await ensureHistory(`${ROOT}/contents`);
    const existing = await history.read(blobPath(key));
    if (existing.ok) {
      if (await hash(existing.value) !== key) throw new Error(`Corrupt recovery contents: ${key}`);
    } else {
      if (existing.error.code !== "not-found") throw new Error(existing.error.message);
      requireCurrentProject(isCurrent);
      unwrap(await history.write(blobPath(key), bytes));
    }
    return key;
  };
  const contents = async (key: string | null): Promise<Uint8Array | null> => {
    if (key === null) return null;
    const bytes = unwrap(await history.read(blobPath(key)));
    if (await hash(bytes) !== key) throw new Error(`Corrupt recovery contents: ${key}`);
    return bytes;
  };
  let operations = projectOperations.get(fs);
  if (operations === undefined) { operations = new Map(); projectOperations.set(fs, operations); }
  const serial = async <T>(action: () => Promise<T>): Promise<T> => {
    const previous = operations.get(projectId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => { release = resolve; });
    operations.set(projectId, next);
    await previous;
    try { return await action(); } finally { release(); if (operations.get(projectId) === next) operations.delete(projectId); }
  };
  const manifestPath = (id: string): string => `${ROOT}/groups/${id}.json`;
  const blobPath = (hash: string): string => `${ROOT}/contents/${hash}`;
  const hash = async (bytes: Uint8Array): Promise<string> => {
    const value = await env.hash(bytes);
    if (!digestPattern.test(value)) throw new Error("History requires a valid SHA-256 digest.");
    return value;
  };
  const canonical = (path: string): Promise<string> =>
    checkpointFilePath((parent) => fs.listProject(projectId, parent), path);
  const current = async (path: string): Promise<Uint8Array | null> => {
    if (env.current !== undefined) return await env.current(path);
    const bytes = await fs.readProject(projectId, path);
    if (bytes.ok) return bytes.value;
    if (bytes.error.code === "not-found") return null;
    throw new Error(bytes.error.message);
  };
  const curationProtections = async (): Promise<{ path: string; groupId: string; owner: CurationOwner }[]> => {
    const stored = await history.read(CURATION_PROTECTION);
    if (!stored.ok) {
      if (stored.error.code === "not-found") return [];
      throw new Error(stored.error.message);
    }
    const value: unknown = JSON.parse(utf8Decode(stored.value));
    if (!Array.isArray(value) || value.some((row) =>
      typeof row !== "object" || row === null || typeof row.path !== "string" || !validPath(row.path)
      || typeof row.groupId !== "string" || !idPattern.test(row.groupId)
      || typeof row.owner !== "object" || row.owner === null
      || typeof row.owner.mainPath !== "string" || !validPath(row.owner.mainPath)
      || typeof row.owner.projectFolder !== "string" || row.owner.projectFolder !== "" && !validPath(row.owner.projectFolder))) {
      throw new Error("Invalid curation structural-review protection record.");
    }
    return value as { path: string; groupId: string; owner: CurationOwner }[];
  };
  const protectCurationPaths = async (groupId: string, owner: CurationOwner, paths: readonly string[]): Promise<void> => {
    const existing = await curationProtections();
    const keys = new Set(existing.map((entry) => `${foldPath(entry.path)}|${entry.groupId}`));
    for (const path of paths) if (!keys.has(`${foldPath(path)}|${groupId}`)) existing.push({ path, groupId, owner: { ...owner } });
    await ensureHistory(ROOT);
    unwrap(await history.write(CURATION_PROTECTION, utf8Encode(JSON.stringify(existing))));
  };
  const savedCurrent = async (path: string): Promise<Uint8Array | null> => {
    const read = await fs.readProject(projectId, path);
    if (read.ok) return read.value;
    if (read.error.code === "not-found") return null;
    throw new Error(read.error.message);
  };
  const fileEntryExists = async (path: string): Promise<boolean> => {
    const separator = path.lastIndexOf("/");
    const parent = separator < 0 ? "" : path.slice(0, separator);
    const name = path.slice(separator + 1);
    const listed = await fs.listProject(projectId, parent);
    if (!listed.ok) {
      if (listed.error.code === "not-found") return false;
      throw new Error(listed.error.message);
    }
    return listed.value.some((entry) => foldPath(entry.name) === foldPath(name));
  };
  const currentHash = async (path: string): Promise<string | null> => { const bytes = await current(path); return bytes === null ? null : hash(bytes); };
  const hashNullable = async (bytes: Uint8Array | null): Promise<string | null> => bytes === null ? null : hash(bytes);
  const diskHash = async (path: string): Promise<string | null> => {
    const bytes = await savedCurrent(path);
    return bytes === null ? null : hash(bytes);
  };
  const boundedDiskHash = async (path: string, expectedLength: number): Promise<string | null> => {
    const stat = await fs.statProject(projectId, path);
    if (!stat.ok) {
      if (stat.error.code === "not-found") return null;
      throw new Error(stat.error.message);
    }
    if (stat.value.kind !== "file" || stat.value.size !== expectedLength) return null;
    const read = await fs.readProjectBounded(projectId, path, expectedLength, neverAbortedRead);
    if (!read.ok) {
      if (read.error.code === "not-found") return null;
      throw new Error(read.error.message);
    }
    if (read.value.byteLength !== expectedLength) return null;
    return hash(read.value);
  };
  const persistedBytesMatch = async (path: string, expected: Uint8Array | null): Promise<boolean> => {
    if (expected === null) return !(await fileEntryExists(path));
    const stat = await fs.statProject(projectId, path);
    if (!stat.ok) {
      if (stat.error.code === "not-found") return false;
      throw new Error(stat.error.message);
    }
    if (stat.value.kind !== "file" || stat.value.size !== expected.byteLength) return false;
    const read = await fs.readProject(projectId, path);
    if (!read.ok) {
      if (read.error.code === "not-found") return false;
      throw new Error(read.error.message);
    }
    return read.value.byteLength === expected.byteLength && sameBytes(read.value, expected);
  };
  const cloneCheckpointFile = (file: CheckpointFile): CheckpointFile => ({
    ...file,
    ...(file.dependsOn === undefined ? {} : { dependsOn: [...file.dependsOn] }),
    ...(file.retainedSlots === undefined ? {} : { retainedSlots: [file.retainedSlots[0], file.retainedSlots[1]] as RetainedSlots }),
  });
  const cloneCheckpointGroup = (group: CheckpointGroup): CheckpointGroup => ({
    ...group,
    files: group.files.map(cloneCheckpointFile),
    uncovered: group.uncovered.map((entry) => ({ ...entry })),
    curationOwner: group.curationOwner === null ? null : { ...group.curationOwner },
  });
  const parseManifest = (id: string, manifestBytes: Uint8Array): {
    readonly group: CheckpointGroup;
    readonly capturedFiles: CheckpointFile[];
    readonly capturedIndices: Map<string, number>;
  } => {
    const value: unknown = JSON.parse(utf8Decode(manifestBytes));
    if (typeof value !== "object" || value === null) throw new Error("Invalid recovery manifest.");
    const raw = value as Partial<CheckpointGroup>;
    const group: CheckpointGroup = {
      ...raw,
      files: Array.isArray(raw.files) ? raw.files.map((file) => {
        const candidate = file as CheckpointFile;
        return {
          ...candidate,
          writeReceipt: typeof candidate.writeReceipt === "boolean"
            ? candidate.writeReceipt
            : raw.schema !== 4 && raw.reason !== "named" && candidate.status === "written",
        };
      }) : raw.files,
      writeMode: raw.schema === 3 || raw.schema === 4 ? raw.writeMode as CheckpointGroup["writeMode"] : "replace",
      creationPolicy: raw.schema === 3 || raw.schema === 4 ? raw.creationPolicy as CheckpointGroup["creationPolicy"] : null,
      name: raw.name ?? null,
      restores: raw.restores ?? null,
      uncovered: raw.uncovered ?? [],
      curationOwner: raw.schema === 4 ? raw.curationOwner ?? null : null,
      curationPurpose: raw.schema === 4 ? raw.curationPurpose ?? null : null,
    } as CheckpointGroup;
    if ((group.schema !== 1 && group.schema !== 2 && group.schema !== 3 && group.schema !== 4)
      || (group.schema === 3 || group.schema === 4
        ? group.writeMode !== "replace" && group.writeMode !== "create-only"
          || group.creationPolicy !== null && group.creationPolicy !== "native-region-brush"
          || group.creationPolicy !== null && group.writeMode !== "create-only"
        : "writeMode" in raw || "creationPolicy" in raw)
      || (group.schema === 4
        ? group.reason !== "before-curation" || group.curationOwner === null
          || typeof group.curationOwner.mainPath !== "string" || !validPath(group.curationOwner.mainPath)
          || typeof group.curationOwner.projectFolder !== "string" || group.curationOwner.projectFolder !== "" && !validPath(group.curationOwner.projectFolder)
          || group.writeMode !== "replace" || group.creationPolicy !== null
          || !["initial", "remaining", "inverse"].includes(group.curationPurpose ?? "")
        : "curationOwner" in raw || "curationPurpose" in raw)
      || group.id !== id || !["before-wizard", "before-script", "before-restore", "before-curation", "named"].includes(group.reason) || typeof group.time !== "string"
      || !(group.name === null || typeof group.name === "string") || !(group.restores === null || typeof group.restores === "string")
      || !Array.isArray(group.files) || (group.files.length === 0 && group.reason !== "named") || !Array.isArray(group.uncovered)) throw new Error("Invalid recovery manifest.");
    const seen = new Set<string>();
    for (const file of group.files) {
      if (typeof file !== "object" || file === null || typeof file.path !== "string" || !validPath(file.path)
        || ![file.before, file.after].every((key) => key === null || typeof key === "string" && digestPattern.test(key))
        || typeof file.writeReceipt !== "boolean"
        || (file.retainedSlots !== undefined && !describesSlots(file.retainedSlots))
        || (file.dependsOn !== undefined && (!Array.isArray(file.dependsOn) || file.dependsOn.some((path) => typeof path !== "string" || !validPath(path))))
        || !["pending", "writing", "written", "failed", "already-as-wanted", "kept-uncertain", "kept-changed", "uncovered"].includes(file.status)
        || !(file.message === null || typeof file.message === "string") || seen.has(foldPath(file.path))) throw new Error("Invalid recovery manifest entry.");
      seen.add(foldPath(file.path));
    }
    if (group.writeMode === "create-only" && (group.schema !== 3 || group.reason !== "before-wizard"
      || group.files.some((file) => file.before !== null || file.after === null))) {
      throw new Error("Invalid creation-only checkpoint manifest.");
    }
    if (group.schema === 1 && group.files.some((file) => "dependsOn" in file)
      || group.schema === 2 && !group.files.some((file) => (file.dependsOn?.length ?? 0) > 0)) throw new Error("Invalid recovery manifest schema for checkpoint dependencies.");
    for (const file of group.uncovered) {
      if (typeof file !== "object" || file === null || typeof file.path !== "string" || !validPath(file.path)
        || !["type", "size"].includes(file.reason) || !Number.isSafeInteger(file.size) || file.size < 0) throw new Error("Invalid uncovered checkpoint entry.");
    }
    const capturedFiles = group.files.map(cloneCheckpointFile);
    const capturedIndices = new Map(capturedFiles.map((file, index) => [file.path, index]));
    return { group, capturedFiles, capturedIndices };
  };
  type ProgressUpdate = { readonly kind: "event"; readonly index: number; readonly file: CheckpointFile }
    | { readonly kind: "snapshot"; readonly files: CheckpointFile[] };
  const parseProgressRecord = (
    bytes: Uint8Array,
    id: string,
    group: CheckpointGroup,
    capturedFiles: readonly CheckpointFile[],
    capturedIndices: ReadonlyMap<string, number>,
  ): ProgressUpdate | null => {
    const decoded: unknown = JSON.parse(utf8Decode(bytes));
    if (typeof decoded !== "object" || decoded === null) return null;
    const value = decoded as Record<string, unknown>;
    if (value.recordType === "file-progress") {
      const candidate = value.file;
      if (value.version !== 1 || value.id !== id || value.schema !== group.schema
        || value.writeMode !== group.writeMode || value.creationPolicy !== group.creationPolicy
        || typeof candidate !== "object" || candidate === null) return null;
      const file = {
        ...(candidate as CheckpointFile),
        writeReceipt: typeof (candidate as CheckpointFile).writeReceipt === "boolean"
          ? (candidate as CheckpointFile).writeReceipt
          : group.schema !== 4 && group.reason !== "named" && (candidate as CheckpointFile).status === "written",
      };
      if (typeof file.path !== "string" || !validPath(file.path)
        || ![file.before, file.after].every((key) => key === null || typeof key === "string" && digestPattern.test(key))
        || typeof file.writeReceipt !== "boolean"
        || (file.retainedSlots !== undefined && !describesSlots(file.retainedSlots))
        || (file.dependsOn !== undefined && (!Array.isArray(file.dependsOn) || file.dependsOn.some((path) => typeof path !== "string" || !validPath(path))))
        || !["pending", "writing", "written", "failed", "already-as-wanted", "kept-uncertain", "kept-changed", "uncovered"].includes(file.status)
        || !(file.message === null || typeof file.message === "string")) return null;
      const index = capturedIndices.get(file.path);
      if (index === undefined) return null;
      const base = capturedFiles[index]!;
      const afterAllowed = group.writeMode !== "create-only" && group.reason === "before-wizard" || file.after === base.after;
      if (file.before !== base.before || !afterAllowed
        || (group.schema === 1 && "dependsOn" in file)
        || JSON.stringify(file.dependsOn ?? []) !== JSON.stringify(base.dependsOn ?? [])
        || file.retainedSlots?.[0] !== base.retainedSlots?.[0] || file.retainedSlots?.[1] !== base.retainedSlots?.[1]
        || group.reason === "before-restore" && notRestored(base) && file.status !== base.status) return null;
      return { kind: "event", index, file };
    }
    const rawUpdate = decoded as Partial<CheckpointGroup>;
    const update = {
      ...rawUpdate,
      files: Array.isArray(rawUpdate.files) ? rawUpdate.files.map((candidate) => {
        const file = candidate as CheckpointFile;
        return {
          ...file,
          writeReceipt: typeof file.writeReceipt === "boolean"
            ? file.writeReceipt
            : rawUpdate.schema !== 4 && rawUpdate.reason !== "named" && file.status === "written",
        };
      }) : rawUpdate.files,
      writeMode: rawUpdate.schema === 3 ? rawUpdate.writeMode : "replace",
      creationPolicy: rawUpdate.schema === 3 ? rawUpdate.creationPolicy : null,
    } as CheckpointGroup;
    if (update.schema !== group.schema || update.id !== id || update.writeMode !== group.writeMode
      || update.creationPolicy !== group.creationPolicy || !Array.isArray(update.files) || update.files.length !== capturedFiles.length) return null;
    if (!update.files.every((file, index) => (group.schema !== 1 || !("dependsOn" in file))
      && file.path === capturedFiles[index]!.path && file.before === capturedFiles[index]!.before
      && (file.after === null || digestPattern.test(file.after))
      && (group.writeMode === "create-only" ? file.before === null && file.after === capturedFiles[index]!.after
        : group.reason === "before-wizard" || file.after === capturedFiles[index]!.after)
      && JSON.stringify(file.dependsOn ?? []) === JSON.stringify(capturedFiles[index]!.dependsOn ?? [])
      && typeof file.writeReceipt === "boolean"
      && file.retainedSlots?.[0] === capturedFiles[index]!.retainedSlots?.[0]
      && file.retainedSlots?.[1] === capturedFiles[index]!.retainedSlots?.[1]
      && ["pending", "writing", "written", "failed", "already-as-wanted", "kept-uncertain", "kept-changed", "uncovered"].includes(file.status)
      && (group.reason !== "before-restore" || !notRestored(capturedFiles[index]!) || file.status === capturedFiles[index]!.status)
      && (file.message === null || typeof file.message === "string"))) return null;
    return { kind: "snapshot", files: update.files };
  };
  const listProgressRecords = async (id: string): Promise<{ readonly name: string; readonly sequence: bigint }[]> => {
    const progress = await history.list(`${ROOT}/progress/${id}`);
    if (!progress.ok && progress.error.code !== "not-found") throw new Error(progress.error.message);
    if (!progress.ok) return [];
    const records = progress.value
      .filter((entry) => entry.kind === "file" && /^\d+\.json$/.test(entry.name))
      .map((entry) => ({ name: entry.name, sequence: BigInt(entry.name.slice(0, -5)) }));
    const sequenceKey = JSON.stringify([projectId, id]);
    const observedNext = records.reduce((largest, entry) => (entry.sequence > largest ? entry.sequence : largest), 0n) + 1n;
    if (observedNext > (nextSequences.get(sequenceKey) ?? 1n)) nextSequences.set(sequenceKey, observedNext);
    records.sort((a, b) => (a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0));
    return records;
  };
  const replayRecords = async (
    id: string,
    records: readonly { readonly name: string }[],
    group: CheckpointGroup,
    capturedFiles: readonly CheckpointFile[],
    capturedIndices: ReadonlyMap<string, number>,
  ): Promise<void> => {
    const newerEvents: { readonly index: number; readonly file: CheckpointFile }[] = [];
    for (let recordIndex = records.length - 1; recordIndex >= 0; recordIndex--) {
      const record = records[recordIndex]!;
      const bytes = await history.read(`${ROOT}/progress/${id}/${record.name}`);
      if (!bytes.ok) continue;
      try {
        const update = parseProgressRecord(bytes.value, id, group, capturedFiles, capturedIndices);
        if (update === null) continue;
        if (update.kind === "snapshot") {
          group.files = update.files;
          break;
        }
        newerEvents.push(update);
      } catch { /* A partial progress record leaves the preceding durable record authoritative. */ }
    }
    for (let eventIndex = newerEvents.length - 1; eventIndex >= 0; eventIndex--) {
      const event = newerEvents[eventIndex]!;
      group.files[event.index] = event.file;
    }
  };
  const load = async (id: string): Promise<CheckpointGroup> => {
    if (!idPattern.test(id)) throw new Error("Invalid recovery group identity.");
    const manifestBytes = unwrap(await history.read(manifestPath(id)));
    const { group, capturedFiles, capturedIndices } = parseManifest(id, manifestBytes);
    const records = await listProgressRecords(id);
    if (records.length > 0) await replayRecords(id, records, group, capturedFiles, capturedIndices);
    return group;
  };
  const loadForRegisterWritten = async (id: string) => {
    if (!idPattern.test(id)) throw new Error("Invalid recovery group identity.");
    const manifestBytes = unwrap(await history.read(manifestPath(id)));
    const records = await listProgressRecords(id);
    const cached = registerCache.get(id);
    const recordNames = new Set(records.map((entry) => entry.name));
    const cacheValid = cached !== undefined
      && sameBytes(manifestBytes, cached.manifestBytes)
      && [...cached.appliedNames].every((name) => recordNames.has(name))
      && records.every((entry) => cached.appliedNames.has(entry.name) || entry.sequence > cached.maxSequence);
    let group: CheckpointGroup;
    let capturedFiles: CheckpointFile[];
    let capturedIndices: Map<string, number>;
    if (cacheValid) {
      group = cloneCheckpointGroup(cached.group);
      capturedFiles = cached.capturedFiles;
      capturedIndices = cached.capturedIndices;
      const unapplied = records.filter((entry) => !cached.appliedNames.has(entry.name));
      if (unapplied.length > 0) await replayRecords(id, unapplied, group, capturedFiles, capturedIndices);
    } else {
      const parsed = parseManifest(id, manifestBytes);
      group = parsed.group;
      capturedFiles = parsed.capturedFiles;
      capturedIndices = parsed.capturedIndices;
      if (records.length > 0) await replayRecords(id, records, group, capturedFiles, capturedIndices);
    }
    const maxObservedSeq = records.length === 0 ? 0n : records[records.length - 1]!.sequence;
    return {
      group,
      commit: (writtenSeq: bigint, updatedGroup: CheckpointGroup): void => {
        const appliedNames = new Set(records.map((entry) => entry.name));
        appliedNames.add(`${writtenSeq}.json`);
        registerCache.set(id, {
          manifestBytes,
          capturedFiles,
          capturedIndices,
          group: cloneCheckpointGroup(updatedGroup),
          appliedNames,
          maxSequence: writtenSeq > maxObservedSeq ? writtenSeq : maxObservedSeq,
        });
      },
    };
  };
  const capture = async (targets: readonly CaptureTarget[], reason: CheckpointGroup["reason"], options: {
    readonly name?: string | null;
    readonly restores?: string | null;
    readonly uncovered?: readonly CheckpointUncovered[];
    readonly isolateRefusals?: boolean;
    readonly curationOwner?: CurationOwner;
    readonly curationPurpose?: CurationPurpose;
  } = {}, isCurrent?: (() => boolean) | null, creation?: {
    readonly guard: (path: string, bytes: Uint8Array) => Promise<string | null>;
    readonly isCurrent: (() => boolean) | null;
    readonly policy: CheckpointCreationPolicy | null;
  }): Promise<CheckpointGroup> => {
    if (targets.length === 0 && reason !== "named") throw new Error("A checkpoint needs at least one destination.");
    const seen = new Set<string>();
    const restoring = reason === "before-restore";
    const prepared: { path: string; before: Uint8Array | null; after: Uint8Array | null; noOp: RestoreNoOp | null; dependsOn: string[]; retainedSlots?: RetainedSlots }[] = [];
    const discardHistory = targets.some((target) => (target.dependsOn?.length ?? 0) > 0);
    for (const target of targets) {
      if (seen.has(foldPath(target.path))) throw new Error(`Duplicate destination: ${target.path}`);
      seen.add(foldPath(target.path));
      const dependsOn = "dependsOn" in target ? await Promise.all((target.dependsOn ?? []).map((dependency) => canonical(dependency))) : [];
      if (creation !== undefined) {
        if (!("bytes" in target) || target.bytes === null) throw new Error("Creation-only checkpoints require file bytes and cannot delete destinations.");
        requireCurrentProject(creation.isCurrent);
      }
      if ("noOp" in target) {
        const receipt = "receipt" in target ? target.receipt : undefined;
        prepared.push({ path: target.path, before: receipt?.before?.slice() ?? null, after: receipt?.after?.slice() ?? null, noOp: target.noOp, dependsOn });
        continue;
      }
      const conflict = restoring ? await pathConflict(canonical, target.path) : null;
      if (conflict !== null) {
        prepared.push({ path: target.path, before: null, after: null, noOp: { status: "kept-changed", message: conflict }, dependsOn });
        continue;
      }
      const path = restoring ? target.path : await canonical(target.path);
      if ((reason === "before-script" || reason === "before-curation" || creation !== undefined) && path !== target.path) throw new Error(spellingChanged(target.path, path));
      // Pre-save checkpoints compare persisted bytes instead of an editor's deliberately dirty buffer.
      if (creation !== undefined) {
        requireCurrentProject(creation.isCurrent);
        if (await fileEntryExists(path)) throw new Error(`Creation-only destination already exists: ${path}`);
        requireCurrentProject(creation.isCurrent);
      }
      // Creation-only capture proves absence from the namespace; it must not read existing destination bytes.
      let before: Uint8Array | null;
      if (reason === "before-curation" && "checkpointBefore" in target) {
        before = target.checkpointBefore?.slice() ?? null;
        if (!await persistedBytesMatch(path, before)) throw new Error(`${path} persisted Before changed during curation capture.`);
      } else {
        // Pre-save checkpoints compare persisted bytes instead of an editor's deliberately dirty buffer.
        before = creation !== undefined ? null
          : reason === "named" && "expectedBefore" in target ? await savedCurrent(path) : await current(path);
      }
      const changed = reason === "before-curation" && "expectedBefore" in target
        ? !sameBytes(await current(path), target.expectedBefore ?? null)
        : "expectedBefore" in target && !sameBytes(before, target.expectedBefore);
      if (changed && reason === "before-curation") throw new Error(`${path} changed since curation review; review the current file again.`);
      let bytes = target.bytes;
      let retainedSlots: RetainedSlots | undefined;
      if (!changed && restoring && isTileset(path)) {
        const saved = await savedCurrent(path);
        const protection = protectSavedSlots(path, saved, bytes, discardHistory);
        if (protection !== null) {
          if (!sameBytes(before, saved)) throw new Error(`${path} has unsaved changes; save or discard them before restoring an older tileset layout.`);
          if ("keep" in protection) {
            prepared.push({ path, before, after: before, noOp: protection.keep, dependsOn });
            continue;
          }
          bytes = protection.bytes;
          retainedSlots = protection.retained;
        }
      }
      const refused = changed ? `${path} changed since review; choose the version again.`
        : reason !== "named" && !sameBytes(before, bytes) ? await env.guard(path, bytes === null, bytes,
          reason === "before-curation" && "checkpointBefore" in target
            ? { discardHistory: true, curation: { expectedBuffer: target.expectedBefore ?? null } }
            : discardHistory ? { discardHistory: true } : undefined) : null;
      if (refused !== null) {
        if (options.isolateRefusals !== true) throw new Error(refused);
        prepared.push({ path, before: null, after: null, noOp: { status: "failed", message: refused }, dependsOn });
        continue;
      }
      prepared.push({ path, before, after: reason === "named" ? before : bytes?.slice() ?? null, noOp: null, dependsOn,
        ...(retainedSlots === undefined ? {} : { retainedSlots }) });
    }
    const targetsByPath = new Set(prepared.map(({ path }) => foldPath(path)));
    for (const file of prepared) {
      if (file.dependsOn.some((dependency) => foldPath(dependency) === foldPath(file.path) || !targetsByPath.has(foldPath(dependency)))) {
        throw new Error(`${file.path} has an invalid checkpoint dependency.`);
      }
    }
    const dependencies = new Map<string, string[]>();
    for (const file of prepared) dependencies.set(foldPath(file.path), file.dependsOn.map(foldPath));
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visitDependency = (path: string): void => {
      if (visiting.has(path)) throw new Error("Checkpoint dependencies must not contain a cycle.");
      if (visited.has(path)) return;
      visiting.add(path);
      for (const dependency of dependencies.get(path) ?? []) visitDependency(dependency);
      visiting.delete(path);
      visited.add(path);
    };
    for (const path of dependencies.keys()) visitDependency(path);
    const collisions = prepared.filter((file) => file.before !== null).map((file) => file.path);
    const currentRequest = creation?.isCurrent ?? isCurrent;
    requireCurrentProject(currentRequest);
    if (creation === undefined && (reason === "before-script" ? !await env.consent(collisions, "reviewed-scripts")
      : reason === "before-wizard" && collisions.length > 0 && !await env.consent(collisions))) {
      throw new Error("Cancelled; no target files changed.");
    }
    requireCurrentProject(currentRequest);
    const id = env.newId();
    if (!idPattern.test(id)) throw new Error("Invalid new checkpoint identity.");
    const known = await history.read(manifestPath(id));
    requireCurrentProject(currentRequest);
    if (known.ok || known.error.code !== "not-found") throw new Error("Could not reserve a new checkpoint identity.");
    const group: CheckpointGroup = {
      schema: options.curationOwner !== undefined ? 4 : creation !== undefined ? 3 : prepared.some((file) => file.dependsOn.length > 0) ? 2 : 1,
      writeMode: creation === undefined ? "replace" : "create-only",
      creationPolicy: creation?.policy ?? null,
      id, reason, time: env.time(), name: options.name ?? null, restores: options.restores ?? null,
      files: [], uncovered: [...(options.uncovered ?? [])],
      curationOwner: options.curationOwner === undefined ? null : { ...options.curationOwner },
      curationPurpose: options.curationPurpose ?? null,
    };
    for (const file of prepared) group.files.push({
      path: file.path,
      before: file.before === null ? null : await store(file.before, currentRequest),
      after: file.after === null ? null : await store(file.after, currentRequest),
      status: file.noOp?.status ?? (reason === "named" ? "written" : "pending"),
      writeReceipt: false,
      message: file.noOp?.message ?? null,
      ...(file.dependsOn.length === 0 ? {} : { dependsOn: file.dependsOn }),
      ...(file.retainedSlots === undefined ? {} : { retainedSlots: file.retainedSlots }),
    });
    await captureManifest(group, currentRequest);
    return group;
  };
  const dependentsOf = (group: CheckpointGroup, path: string): CheckpointFile[] =>
    group.files.filter((file) => file.dependsOn?.some((dependency) => foldPath(dependency) === foldPath(path)) === true);
  const restoreDependencies = (group: CheckpointGroup, path: string): string[] =>
    dependentsOf(group, path).map((file) => file.path);
  const selectedRestoreDependencies = (group: CheckpointGroup, file: CheckpointFile, selectedPaths: ReadonlySet<string>): string[] =>
    restoreDependencies(group, file.path).filter((path) => selectedPaths.has(foldPath(path)));
  const restoreOrder = (files: readonly CheckpointFile[], group: CheckpointGroup): CheckpointFile[] => {
    const ordered: CheckpointFile[] = [];
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visitPrerequisiteFirst = (file: CheckpointFile): void => {
      const key = foldPath(file.path);
      if (visiting.has(key)) throw new Error("Checkpoint dependencies must not contain a cycle.");
      if (visited.has(key)) return;
      visiting.add(key);
      for (const dependency of restoreDependencies(group, file.path)) {
        const prerequisite = files.find((candidate) => foldPath(candidate.path) === foldPath(dependency));
        if (prerequisite !== undefined) visitPrerequisiteFirst(prerequisite);
      }
      visiting.delete(key);
      visited.add(key);
      ordered.push(file);
    };
    for (const file of files) visitPrerequisiteFirst(file);
    return ordered;
  };
  const prerequisitesReady = async (group: CheckpointGroup, file: CheckpointFile, intended?: readonly Uint8Array[]): Promise<string | null> => {
    const indices = fileIndexByPath(group);
    for (const path of file.dependsOn ?? []) {
      const prerequisiteIndex = indices.get(foldPath(path));
      const prerequisite = prerequisiteIndex === undefined ? undefined : group.files[prerequisiteIndex];
      if (prerequisiteIndex === undefined || prerequisite === undefined
        || prerequisite.status !== "written" && prerequisite.status !== "already-as-wanted"
        || await canonical(path) !== prerequisite.path) {
        return `${file.path} depends on ${path}, which is not at the checkpoint's recorded version.`;
      }
      const observed = intended === undefined
        ? await diskHash(path)
        : await boundedDiskHash(path, intended[prerequisiteIndex]!.byteLength);
      if (observed !== prerequisite.after) return `${file.path} depends on ${path}, which is not at the checkpoint's recorded version.`;
    }
    return null;
  };
  const executeCreationOnly = async (group: CheckpointGroup, request?: CheckpointCreationAuthority): Promise<CheckpointGroup> => {
    if (group.schema !== 3 || group.reason !== "before-wizard"
      || group.files.some((file) => file.before !== null || file.after === null)) {
      throw new Error("Invalid creation-only checkpoint intent.");
    }
    if (!group.files.some((file) => file.status !== "written" && file.status !== "uncovered")) return group;
    const intended: Uint8Array[] = [];
    for (const file of group.files) intended.push((await contents(file.after))!);
    const ordered: CheckpointFile[] = [];
    const indices = fileIndexByPath(group);
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (file: CheckpointFile): void => {
      const key = foldPath(file.path);
      if (visiting.has(key)) throw new Error("Checkpoint dependencies must not contain a cycle.");
      if (visited.has(key)) return;
      visiting.add(key);
      for (const dependency of file.dependsOn ?? []) {
        const prerequisiteIndex = indices.get(foldPath(dependency));
        const prerequisite = prerequisiteIndex === undefined ? undefined : group.files[prerequisiteIndex];
        if (prerequisite === undefined) throw new Error("Checkpoint dependency does not name a file in its group.");
        visit(prerequisite);
      }
      visiting.delete(key);
      visited.add(key);
      ordered.push(file);
    };
    for (const file of group.files) visit(file);
    if (request === undefined && group.creationPolicy !== null) {
      if (group.creationPolicy !== "native-region-brush") throw new Error(`Unsupported checkpoint creation policy: ${String(group.creationPolicy)}.`);
      const revalidator = env.revalidateCreation;
      if (revalidator === undefined) throw new Error("The native region brush recovery validator is unavailable; no files were written.");
      const targets: CheckpointTarget[] = group.files.map((file, index) => ({
        path: file.path,
        bytes: intended[index]!,
        expectedBefore: null,
        ...(file.dependsOn === undefined ? {} : { dependsOn: [...file.dependsOn] }),
      }));
      let authority: CheckpointCreationAuthority | null;
      try {
        authority = await revalidator(group.creationPolicy, targets);
      } catch (error) {
        throw new Error(`The native region brush recovery validator failed: ${message(error)}; no files were written.`);
      }
      if (authority === null) throw new Error("The native region brush recovery validator refused the current source graph or output claims; no files were written.");
      request = authority;
    }
    for (const file of ordered) {
      if (file.status === "written" || file.status === "uncovered") continue;
      const index = indices.get(foldPath(file.path))!;
      const bytes = intended[index]!;
      const previousStatus = file.status;
      const uncertain = previousStatus === "writing";
      let writeInvoked = false;
      let writeIntentRecorded = false;
      try {
        requireCurrentProject(request?.isCurrent);
        const dependencyRefusal = await prerequisitesReady(group, file, intended);
        if (dependencyRefusal !== null) throw new Error(dependencyRefusal);
        file.status = "writing";
        file.message = null;
        try {
          await persist(group, file);
          writeIntentRecorded = true;
        } catch (error) {
          file.status = previousStatus;
          file.message = `Could not record the write intent: ${message(error)}`;
          break;
        }
        const refused = await env.guard(file.path, false, bytes);
        if (refused !== null) throw new Error(refused);
        requireCurrentProject(request?.isCurrent);
        const requestRefusal = request === undefined ? null : await request.guard(file.path, bytes);
        if (requestRefusal !== null) throw new Error(requestRefusal);
        requireCurrentProject(request?.isCurrent);
        const finalDependencyRefusal = await prerequisitesReady(group, file, intended);
        if (finalDependencyRefusal !== null) throw new Error(finalDependencyRefusal);
        requireCurrentProject(request?.isCurrent);
        if (await canonical(file.path) !== file.path) throw new Error(`Destination spelling changed: ${file.path}`);
        requireCurrentProject(request?.isCurrent);
        if (await fileEntryExists(file.path)) throw new Error(`Creation-only destination already exists: ${file.path}`);
        const finalRequestRefusal = request === undefined ? null : await request.guard(file.path, bytes);
        if (finalRequestRefusal !== null) throw new Error(finalRequestRefusal);
        requireCurrentProject(request?.isCurrent);
        if (await prerequisitesReady(group, file, intended) !== null) {
          throw new Error(`${file.path} cannot be written because a dependency changed during the final check.`);
        }
        if (await canonical(file.path) !== file.path) throw new Error(`Destination spelling changed: ${file.path}`);
        requireCurrentProject(request?.isCurrent);
        const finalRefusal = await env.guard(file.path, false, bytes);
        if (finalRefusal !== null) throw new Error(finalRefusal);
        requireCurrentProject(request?.isCurrent);
        let result: PlatformResult<void>;
        if (env.write === undefined) {
          writeInvoked = true;
          result = await fs.writeProject(projectId, file.path, bytes);
        } else {
          result = await env.write(file.path, bytes, {
            groupId: group.id,
            expected: null,
            isCurrent: request?.isCurrent ?? null,
            onTargetWriteStart: () => { writeInvoked = true; },
            reviewedDisk: null,
            onAccepted: null,
            validateBeforeWrite: null,
          });
        }
        unwrap(result);
      } catch (error) {
        let uncertainWrite = uncertain;
        let failure = message(error);
        if (writeInvoked) {
          try {
            uncertainWrite = await fileEntryExists(file.path);
          } catch (probeError) {
            uncertainWrite = true;
            failure += `; destination absence could not be confirmed: ${message(probeError)}`;
          }
          if (uncertainWrite) failure += "; write outcome is uncertain.";
        }
        file.status = writeInvoked
          ? uncertainWrite ? "writing" : "failed"
          : previousStatus;
        file.message = failure;
        if (writeIntentRecorded || writeInvoked) {
          try { await persist(group, file); } catch (historyError) { file.message += `; recovery progress could not be saved: ${message(historyError)}`; }
        }
        break;
      }
      file.status = "written";
      file.writeReceipt = true;
      file.message = "Written";
      try {
        await persist(group, file);
      } catch (error) {
        file.status = "writing";
        file.message = `Write receipt could not be saved; the destination is uncertain: ${message(error)}`;
        break;
      }
    }
    return group;
  };
  const execute = async (group: CheckpointGroup, request?: {
    readonly guard: (path: string, bytes: Uint8Array) => Promise<string | null>;
    readonly isCurrent: (() => boolean) | null;
  }): Promise<CheckpointGroup> => {
    if (group.schema === 4) throw new Error("Curation checkpoints require fresh reviewed recovery; generic Apply and Retry are disabled.");
    if (group.writeMode === "create-only") return executeCreationOnly(group, request);
    if (group.reason === "before-script") throw new Error("Script checkpoints are restore-only. Review the current programs to apply again.");
    const ordered = group.schema === 2 ? { discardHistory: true } : undefined;
    for (const file of group.files) {
      if (file.dependsOn?.some((dependency) => !group.files.some((candidate) => foldPath(candidate.path) === foldPath(dependency)))) {
        throw new Error("Checkpoint dependency does not name a file in its group.");
      }
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visitDependency = (file: CheckpointFile): void => {
      const path = foldPath(file.path);
      if (visiting.has(path)) throw new Error("Checkpoint dependencies must not contain a cycle.");
      if (visited.has(path)) return;
      visiting.add(path);
      for (const dependency of file.dependsOn ?? []) {
        const prerequisite = group.files.find((candidate) => foldPath(candidate.path) === foldPath(dependency));
        if (prerequisite === undefined) throw new Error("Checkpoint dependency does not name a file in its group.");
        visitDependency(prerequisite);
      }
      visiting.delete(path);
      visited.add(path);
    };
    for (const file of group.files) visitDependency(file);
    // Validate ALL referenced bytes before even the first destructive operation.
    const intended = await Promise.all(group.files.map((file) => contents(file.after)));
    await Promise.all(group.files.map((file) => contents(file.before)));
    const protectedPaths = new Set((await curationProtections()).map((entry) => foldPath(entry.path)));
    const protectedTarget = group.files.find((file) =>
      protectedPaths.has(foldPath(file.path))
      && file.status !== "written" && file.status !== "uncovered"
      && !(group.reason === "before-restore" && notRestored(file)));
    if (protectedTarget !== undefined) {
      throw new Error(`${protectedTarget.path} is structurally protected by curation; route this replacement through fresh curation review.`);
    }
    for (let index = 0; index < group.files.length; index++) {
      const file = group.files[index]!;
      if (file.status === "written" || file.status === "uncovered" || (group.reason === "before-restore" && notRestored(file))) continue;
      try {
        const dependencyRefusal = await prerequisitesReady(group, file);
        if (dependencyRefusal !== null) throw new Error(dependencyRefusal);
        if (await canonical(file.path) !== file.path) throw new Error(`Destination spelling changed: ${file.path}`);
        const now = await currentHash(file.path);
        const interrupted = file.status === "writing" || file.status === "failed";
        if (group.reason === "before-restore" && now === file.after && (group.schema !== 2 && !isTileset(file.path) || await diskHash(file.path) === now)) {
          file.status = "already-as-wanted";
          file.message = file.retainedSlots === undefined ? "Already as wanted" : keptSlots(file.retainedSlots);
          await persist(group, file);
          continue;
        }
        if (group.reason === "before-restore" && now !== file.before && !interrupted) {
          throw new Error(`${file.path} changed after the restore started, so it was not restored. Choose the version again.`);
        }
        const refused = await env.guard(file.path, file.after === null, intended[index], ordered);
        if (refused !== null) throw new Error(refused);
        // A failed/unknown write never becomes durable by readback. Fresh permission is needed to retry.
        if ((now !== file.before || interrupted) && !await env.consent([file.path])) throw new Error(`Replacement declined: ${file.path}`);
        if (group.reason === "before-restore") {
          for (const dependent of dependentsOf(group, file.path)) {
            if (await currentHash(dependent.path) !== dependent.before) {
              throw new Error(`${file.path} cannot be restored while dependent ${dependent.path} differs from the version captured before restore.`);
            }
          }
        }
        file.status = "writing";
        file.message = null;
        await persist(group, file);
        const bytes = intended[index]!;
        const lateRefusal = await env.guard(file.path, bytes === null, bytes, ordered);
        if (lateRefusal !== null) throw new Error(lateRefusal);
        const expected = env.write === undefined ? null : await contents(file.before);
        if (await canonical(file.path) !== file.path) throw new Error(`Destination spelling changed: ${file.path}`);
        const tileset = isTileset(file.path);
        const saved = tileset ? await savedCurrent(file.path) : null;
        if (group.schema === 2 || file.retainedSlots !== undefined || group.reason === "before-wizard" && tileset) {
          const savedHash = tileset ? saved === null ? null : await hash(saved) : await diskHash(file.path);
          if (savedHash !== file.before && savedHash !== file.after) {
            throw new Error(`${file.path} no longer matches either version in this checkpoint; the newer saved file was kept.`);
          }
        }
        if (tileset) {
          const oldCount = savedTileset(file.path, saved)?.tiles.length ?? 0;
          if (oldCount > 0 && (savedTileset(file.path, bytes)?.tiles.length ?? 0) < oldCount) {
            throw new Error(`${keptSlots([1, oldCount])} A recovery write cannot remove saved slots. Choose the older version again to restore compatible pixels.`);
          }
        }
        const lateDependencyRefusal = await prerequisitesReady(group, file);
        if (lateDependencyRefusal !== null) throw new Error(lateDependencyRefusal);
        if (await canonical(file.path) !== file.path) throw new Error(`Destination spelling changed: ${file.path}`);
        const finalRefusal = await env.guard(file.path, bytes === null, bytes, ordered);
        if (finalRefusal !== null) throw new Error(finalRefusal);
        if (await prerequisitesReady(group, file) !== null) {
          throw new Error(`${file.path} cannot be written because a dependency changed during the final check.`);
        }
        if (await canonical(file.path) !== file.path) throw new Error(`Destination spelling changed: ${file.path}`);
        const lastRefusal = await env.guard(file.path, bytes === null, bytes, ordered);
        if (lastRefusal !== null) throw new Error(lastRefusal);
        if (env.write !== undefined) unwrap(await env.write(file.path, bytes, {
          groupId: group.id,
          expected,
          isCurrent: null,
          onTargetWriteStart: null,
          reviewedDisk: null,
          onAccepted: null,
          validateBeforeWrite: null,
          ...ordered,
        }));
        else if (bytes !== null) unwrap(await fs.writeProject(projectId, file.path, bytes));
        else if (now !== null) unwrap(await fs.deleteProject(projectId, file.path));
        file.status = "written";
        file.writeReceipt = true;
        file.message = file.retainedSlots !== undefined ? `Restored earlier pixels. ${keptSlots(file.retainedSlots)}`
          : group.reason === "before-restore" ? "Restored" : "Written";
        await persist(group, file);
      } catch (error) {
        file.status = "failed";
        file.message = message(error);
        try { await persist(group, file); } catch (historyError) { file.message += `; recovery progress could not be saved: ${message(historyError)}`; }
        if (group.reason !== "before-restore") break;
      }
    }
    return group;
  };
  const curationSessions = new Map<string, {
    readonly authority: WeakRef<CurationPublicationAuthority>;
    readonly unchanged: ReadonlySet<string>;
    readonly targets: readonly CurationCheckpointTarget[];
  }>();
  const curationTarget = (path: string): boolean => /\.(?:tst|iso|gph|tkrtst|tkrtle)$/i.test(path);
  const curationBytesFor = async (group: CheckpointGroup): Promise<CurationCheckpointTarget[]> => {
    const session = curationSessions.get(group.id);
    if (session === undefined || group.files.length !== session.targets.length) throw new Error("The live curation review targets are unavailable.");
    const targets: CurationCheckpointTarget[] = [];
    for (let index = 0; index < session.targets.length; index++) {
      const target = session.targets[index]!;
      const file = group.files[index]!;
      if (file.path !== target.path
        || JSON.stringify(file.dependsOn ?? []) !== JSON.stringify(target.dependsOn ?? [])) {
        throw new Error("The loaded curation manifest differs from the frozen reviewed paths or dependencies.");
      }
      // Check the durable recovery contents for every row before any target can be changed.
      for (const [version, key, reviewed] of [
        ["Before", file.before, target.checkpointBefore],
        ["After", file.after, target.bytes],
      ] as const) {
        try {
          if (!sameBytes(await contents(key), reviewed)) throw new Error("Stored bytes differ from the frozen review.");
        } catch (error) {
          throw new Error(`${file.path} ${version} recovery snapshot could not be verified: ${message(error)}`);
        }
      }
      targets.push(target);
    }
    return targets;
  };
  const requireCurationAuthority = async (
    group: CheckpointGroup, authority: CurationPublicationAuthority, pending: readonly CheckpointTarget[],
  ): Promise<void> => {
    if (group.schema !== 4 || group.reason !== "before-curation" || group.curationOwner === null
      || curationSessions.get(group.id)?.authority.deref() !== authority || authority.purpose !== group.curationPurpose
      || authority.restores !== group.restores) throw new Error("This curation publication no longer has its original live review authority.");
    requireCurrentProject(authority.isCurrent);
    const refused = await authority.validate(group, pending);
    requireCurrentProject(authority.isCurrent);
    if (refused !== null) throw new Error(refused);
  };
  const curationOrder = (group: CheckpointGroup): CheckpointFile[] => {
    const ordered: CheckpointFile[] = [];
    const visited = new Set<string>();
    const visit = (file: CheckpointFile): void => {
      const key = foldPath(file.path);
      if (visited.has(key)) return;
      for (const dependency of file.dependsOn ?? []) {
        const prerequisite = group.files.find((candidate) => foldPath(candidate.path) === foldPath(dependency));
        if (prerequisite === undefined) throw new Error(`Curation dependency ${dependency} is outside the checkpoint.`);
        visit(prerequisite);
      }
      visited.add(key);
      ordered.push(file);
    };
    for (const file of group.files) visit(file);
    return ordered;
  };
  const executeCuration = async (group: CheckpointGroup, authority: CurationPublicationAuthority): Promise<CheckpointGroup> => {
    if (group.schema !== 4 || group.reason !== "before-curation") throw new Error("Not a curation checkpoint.");
    const targets = await curationBytesFor(group);
    await requireCurationAuthority(group, authority, targets.filter((target) =>
      group.files.find((file) => file.path === target.path)?.status !== "written"));
    const snapshots = new Map(targets.map((target) => [target.path, target]));
    const unchanged = curationSessions.get(group.id)!.unchanged;
    for (const file of curationOrder(group)) {
      if (file.status === "written") {
        const actual = await current(file.path);
        if (await hashNullable(actual) !== file.after) throw new Error(`${file.path} no longer matches its durable curation receipt.`);
        continue;
      }
      const target = snapshots.get(file.path)!;
      const before = target.expectedBefore ?? null;
      const after = target.bytes ?? null;
      try {
        requireCurrentProject(authority.isCurrent);
        const actual = await current(file.path);
        if (!sameBytes(actual, before)) throw new Error(`${file.path} changed since curation review; review the current file again.`);
        if (before === null && await fileEntryExists(file.path)) throw new Error(`Curation destination already exists: ${file.path}`);
        const refused = await authority.guard(file.path, before, after);
        if (refused !== null) throw new Error(refused);
        await requireCurationAuthority(group, authority, targets.filter((candidate) =>
          group.files.find((entry) => entry.path === candidate.path)?.status !== "written"));
        if (unchanged.has(file.path)) {
          if (!await persistedBytesMatch(file.path, after)) throw new Error(`${file.path} no longer matches its reviewed unchanged prerequisite.`);
          await requireCurationAuthority(group, authority, targets.filter((candidate) =>
            group.files.find((entry) => entry.path === candidate.path)?.status !== "written"));
          file.status = "written";
          file.writeReceipt = false;
          file.message = "Unchanged prerequisite verified on disk; no file write or Undo reset.";
          await persist(group, file);
          continue;
        }
        file.status = "writing";
        file.message = null;
        await persist(group, file);
        await requireCurationAuthority(group, authority, targets.filter((candidate) =>
          group.files.find((entry) => entry.path === candidate.path)?.status !== "written"));
        const postIntentGuard = await authority.guard(file.path, before, after);
        if (postIntentGuard !== null) throw new Error(postIntentGuard);
        let acceptedThroughWorkspace = false;
        const validateBeforeWrite = async (): Promise<string | null> => {
          try {
            await requireCurationAuthority(group, authority, targets.filter((candidate) =>
              group.files.find((entry) => entry.path === candidate.path)?.status !== "written"));
            const receivingGuard = await authority.guard(file.path, before, after);
            return receivingGuard;
          } catch (error) { return message(error); }
        };
        if (env.write !== undefined) {
          unwrap(await env.write(file.path, after, {
            groupId: group.id,
            expected: before,
            isCurrent: authority.isCurrent,
            onTargetWriteStart: null,
            discardHistory: true,
            reviewedDisk: { bytes: target.checkpointBefore },
            onAccepted: async (evidence) => {
              acceptedThroughWorkspace = true;
              await authority.onAccepted?.(file.path, before, after, evidence);
            },
            validateBeforeWrite,
          }));
        } else if (after === null) {
          if (actual !== null) {
            const refusal = await validateBeforeWrite();
            if (refusal !== null) throw new Error(refusal);
            unwrap(await fs.deleteProject(projectId, file.path));
          }
        } else {
          const refusal = await validateBeforeWrite();
          if (refusal !== null) throw new Error(refusal);
          const exclusive = env.writeExclusive?.(file.path, after);
          if (exclusive === null || exclusive === undefined) {
            const refusal = await validateBeforeWrite();
            if (refusal !== null) throw new Error(refusal);
            unwrap(await fs.writeProject(projectId, file.path, after));
          } else unwrap(await exclusive);
        }
        file.writeReceipt = after !== null || actual !== null;
        if (!acceptedThroughWorkspace) await authority.onAccepted?.(file.path, before, after, null);
        file.status = "written";
        file.message = before === null && env.writeExclusive == null
          ? "Written; creation uses the single-user, non-atomic check-then-write path."
          : "Written";
        await persist(group, file);
      } catch (error) {
        file.status = "failed";
        file.message = message(error);
        try { await persist(group, file); } catch (historyError) { file.message += `; recovery progress could not be saved: ${message(historyError)}`; }
        break;
      }
    }
    return group;
  };
  const api = {
    async begin(paths: readonly string[], name: string | null = null): Promise<PlatformResult<CheckpointGroup>> {
      try {
        const targets = await Promise.all(paths.map(async (path) => ({ path, bytes: await current(path) })));
        return platformOk(await capture(targets, "before-wizard", { name }));
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async prepareScripts(targets: readonly CheckpointTarget[], name: string, isCurrent?: () => boolean): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await capture(targets, "before-script", { name }, isCurrent)); }
      catch (error) { return platformError("io-error", message(error)); }
    },
    async prepareCuration(
      targets: readonly CurationCheckpointTarget[], owner: CurationOwner, authority: CurationPublicationAuthority,
    ): Promise<CurationPrepareResult> {
      let capturedGroup: CheckpointGroup | null = null;
      try {
        if ((authority.purpose === "initial") !== (authority.restores === null)) throw new Error("Curation recovery purpose and restores link do not agree.");
        if (!validPath(owner.mainPath) || owner.projectFolder !== "" && !validPath(owner.projectFolder)) throw new Error("Curation owner paths must be project-relative.");
        if (targets.length === 0) throw new Error("Curation publication needs at least one target.");
        const frozen: CurationCheckpointTarget[] = targets.map((target) => {
          if (!curationTarget(target.path)) throw new Error(`Unsupported curation target: ${target.path}`);
          if (target.expectedBefore === undefined) throw new Error(`Curation target ${target.path} needs an exact reviewed before-version.`);
          return Object.freeze({
            path: target.path,
            bytes: target.bytes?.slice() ?? null,
            expectedBefore: target.expectedBefore?.slice() ?? null,
            checkpointBefore: target.checkpointBefore?.slice() ?? null,
            ...(target.dependsOn === undefined ? {} : { dependsOn: Object.freeze([...target.dependsOn]) }),
          });
        });
        Object.freeze(frozen);
        const unchanged = new Set(authority.unchangedPrerequisites);
        let verifiedPrerequisites = 0;
        for (const target of frozen) if (unchanged.has(target.path)) {
          if (target.bytes === null || !sameBytes(target.expectedBefore ?? null, target.bytes)) throw new Error(`${target.path} is not an unchanged existing prerequisite.`);
          verifiedPrerequisites += 1;
        }
        if (verifiedPrerequisites !== unchanged.size) throw new Error("An unchanged prerequisite is outside the reviewed targets.");
        const cap = env.maxCurationFileBytes?.() ?? DEFAULT_HISTORY_POLICY.maxCoveredBytes;
        for (const target of frozen) {
          const before = target.expectedBefore ?? null;
          const checkpointBefore = target.checkpointBefore;
          if ((checkpointBefore !== null && checkpointBefore.byteLength > cap)
            || (target.bytes !== null && target.bytes.byteLength > cap)) throw new Error(`${target.path} cannot be captured within the per-file history size limit (${cap} bytes).`);
          const actual = await current(target.path);
          if (!sameBytes(actual, before)) throw new Error(`${target.path} changed before curation capture; review the current file again.`);
          if (!await persistedBytesMatch(target.path, checkpointBefore)) throw new Error(`${target.path} persisted Before does not match the reviewed disk version.`);
        }
        requireCurrentProject(authority.isCurrent);
        const refused = await authority.validate(null, frozen);
        requireCurrentProject(authority.isCurrent);
        if (refused !== null) throw new Error(refused);
        const group = await capture(frozen, "before-curation", {
          restores: authority.restores,
          curationOwner: Object.freeze({ ...owner }),
          curationPurpose: authority.purpose,
        }, authority.isCurrent);
        capturedGroup = group;
        await protectCurationPaths(group.id, owner, group.files.map((file) => file.path));
        curationSessions.set(group.id, { authority: new WeakRef(authority), unchanged, targets: frozen });
        return { ok: true, value: group };
      } catch (error) {
        return { ok: false, error: { code: "io-error", message: message(error) }, capturedGroup };
      }
    },
    async publishCuration(id: string, authority: CurationPublicationAuthority): Promise<PlatformResult<CheckpointGroup>> {
      try {
        const group = await load(id);
        const result = await executeCuration(group, authority);
        return platformOk(result);
      } catch (error) { return platformError("io-error", message(error)); }
      finally { curationSessions.delete(id); }
    },
    async curationProtection(path: string): Promise<PlatformResult<CurationProtection | null>> {
      try {
        const matches = (await curationProtections()).filter((entry) => foldPath(entry.path) === foldPath(path));
        const groups = new Map(matches.map((entry) => [entry.groupId, { id: entry.groupId, owner: entry.owner }]));
        return platformOk(matches.length === 0 ? null : {
          protected: true,
          reason: "curation-review-required",
          groups: [...groups.values()],
        });
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async createOnly(
      targets: readonly CheckpointTarget[],
      guard: (path: string, bytes: Uint8Array) => Promise<string | null>,
      isCurrent: (() => boolean) | null,
      creationPolicy: CheckpointCreationPolicy | null,
    ): Promise<PlatformResult<CheckpointGroup>> {
      try {
        const request = { guard, isCurrent, policy: creationPolicy };
        const group = await capture(targets, "before-wizard", {}, isCurrent ?? undefined, request);
        return platformOk(await execute(group, request));
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async registerWritten(id: string, path: string, bytes: Uint8Array | null): Promise<PlatformResult<CheckpointGroup>> {
      try {
        const loaded = await loadForRegisterWritten(id);
        const { group } = loaded;
        if (group.writeMode === "create-only" || group.reason !== "before-wizard" && group.reason !== "before-script") throw new Error(`Checkpoint group ${id} does not accept wizard writes.`);
        const canonicalPath = await canonical(path);
        const file = group.files.find((entry) => group.reason === "before-script"
          ? canonicalPath === path && entry.path === path
          : foldPath(entry.path) === foldPath(canonicalPath));
        if (file === undefined) throw new Error(`${path} was not in checkpoint group ${id}.`);
        if (group.reason === "before-script") {
          if (file.after !== (bytes === null ? null : await hash(bytes))) throw new Error(`${path} does not match its reviewed result.`);
        } else {
          file.after = bytes === null ? null : await store(bytes);
        }
        file.status = "written";
        file.writeReceipt = true;
        file.message = "Written";
        const writtenSeq = await persist(group, file);
        loaded.commit(writtenSeq, group);
        return platformOk(cloneCheckpointGroup(group));
      } catch (error) {
        registerCache.delete(id);
        return platformError("io-error", message(error));
      }
    },
    async apply(id: string): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await execute(await load(id))); } catch (error) { return platformError("io-error", message(error)); }
    },
    async commit(targets: readonly CheckpointTarget[]): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await execute(await capture(targets, "before-wizard"))); } catch (error) { return platformError("io-error", message(error)); }
    },
    async restoreTargets(targets: readonly CheckpointTarget[], restores: string | null = null, uncovered: readonly CheckpointUncovered[] = []): Promise<PlatformResult<CheckpointGroup>> {
      try {
        const protections = await curationProtections();
        const blocked = targets.find((target) => protections.some((entry) => foldPath(entry.path) === foldPath(target.path)));
        if (blocked !== undefined) throw new Error(`curation-review-required: ${blocked.path} is protected by structural curation; route to its recorded owner for fresh review.`);
        return platformOk(await execute(await capture(targets, "before-restore", { restores, uncovered })));
      }
      catch (error) { return platformError("io-error", message(error)); }
    },
    async createNamedCheckpoint(name: string, targets: readonly CheckpointTarget[], uncovered: readonly CheckpointUncovered[] = []): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await capture(targets, "named", { name: name.trim() || "Checkpoint", uncovered })); }
      catch (error) { return platformError("io-error", message(error)); }
    },
    async preview(id: string, path: string, version: "before" | "after" = "before"): Promise<PlatformResult<{ readonly groupId: string; readonly path: string; readonly sha256: string; readonly bytes: Uint8Array } | null>> {
      try {
        const group = await load(id);
        const file = group.files.find((entry) => entry.path === path);
        if (file === undefined) return platformOk(null);
        const sha256 = file[version];
        if (sha256 === null) return platformOk(null);
        return platformOk({ groupId: id, path, sha256, bytes: (await contents(sha256))!.slice() });
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async retry(id: string): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await execute(await load(id))); } catch (error) { return platformError("io-error", message(error)); }
    },
    async restore(id: string, options: RestoreOptions = {}): Promise<PlatformResult<CheckpointGroup>> {
      try {
        const source = await load(id);
        if (source.schema === 4) throw new Error("Curation checkpoints require fresh reviewed recovery; generic Restore is disabled.");
        const isolateRefusals = source.reason === "before-script";
        const only = options.only === undefined ? null : new Set(options.only.map(foldPath));
        const deleteUncertain = new Set(options.deleteUncertain?.map(foldPath) ?? []);
        const selected = restoreOrder(source.files.filter((file) => only === null || only.has(foldPath(file.path))), source);
        if (selected.length === 0) throw new Error("No checkpoint files were selected for restore.");
        const protectedPaths = new Set((await curationProtections()).map((entry) => foldPath(entry.path)));
        const protectedFile = selected.find((file) => protectedPaths.has(foldPath(file.path)));
        if (protectedFile !== undefined) throw new Error(`${protectedFile.path} is structurally protected by curation; route this replacement through fresh curation review.`);
        if (source.schema >= 2 && selected.length !== source.files.length) {
          throw new Error("Ordered checkpoint dependencies must be restored as a complete group.");
        }
        const selectedPaths = new Set(selected.map((file) => foldPath(file.path)));
        const previousRefusals = new Map<string, string>();
        const eligible: string[] = [];
        for (const file of selected) {
          const blocked = await pathConflict(canonical, file.path);
          if (blocked !== null) previousRefusals.set(file.path, blocked);
          else if (source.reason !== "before-restore" || reversalRefusal(file) === null) eligible.push(file.path);
        }
        const expected = await options.confirmBefore?.(eligible);
        if (expected === null) throw new Error("Cancelled: nothing was changed.");
        const targets: CaptureTarget[] = [];
        for (const file of selected) {
          const restoreDependsOn = selectedRestoreDependencies(source, file, selectedPaths);
          const desiredHash = source.reason === "named" ? file.after : file.before;
          const desired = await contents(desiredHash);
          const kept = previousRefusals.get(file.path) ?? await pathConflict(canonical, file.path);
          if (kept !== null) {
            targets.push(noOp(file.path, "kept-changed", kept, restoreDependsOn));
            continue;
          }
          const reversalBlocked = source.reason === "before-restore" ? reversalRefusal(file) : null;
          if (reversalBlocked !== null && (source.schema !== 2 || desiredHash === null)) {
            targets.push(noOp(file.path, "kept-changed", reversalBlocked, restoreDependsOn));
            continue;
          }
          const actual = await current(file.path);
          if (expected?.has(file.path) && !sameBytes(actual, expected.get(file.path)!)) {
            const refused = `${file.path} changed after restore confirmation, so it was not restored. Choose the version again.`;
            if (!isolateRefusals) throw new Error(refused);
            targets.push(noOp(file.path, "failed", refused, restoreDependsOn));
            continue;
          }
          const actualHash = actual === null ? null : await hash(actual);
          const expectedBefore = actual;
          // A delete requires a successful write receipt, not merely the intent captured before the operation.
          const registeredAfter = file.status === "written" ? file.after : null;
          if (actualHash === desiredHash && (reversalBlocked === null && !isTileset(file.path) || await diskHash(file.path) === desiredHash)) {
            targets.push(noOp(file.path, "already-as-wanted", "Already as wanted", restoreDependsOn, { before: actual, after: desired }));
          } else if (reversalBlocked !== null) {
            targets.push(noOp(file.path, "kept-changed", reversalBlocked, restoreDependsOn));
          } else if (source.reason === "before-restore" && actualHash !== file.after) {
            targets.push(noOp(file.path, "kept-changed", "This file has changed since the previous restore; its newer contents were kept.", restoreDependsOn));
          } else if (source.reason === "before-script" && desiredHash !== null && actualHash !== file.after) {
            targets.push(noOp(file.path, "kept-changed", "The existing file no longer matches either reviewed version, so it was kept.", restoreDependsOn));
          } else if (desiredHash === null && actual !== null && actualHash !== registeredAfter && !deleteUncertain.has(foldPath(file.path))) {
            targets.push(noOp(file.path, "kept-uncertain", "The file no longer matches the bytes recorded by this operation, so it was kept.", restoreDependsOn));
          } else {
            targets.push({ path: file.path, bytes: desired, expectedBefore, dependsOn: restoreDependsOn });
          }
        }
        const group = await capture(targets, "before-restore", { restores: id, uncovered: source.uncovered, isolateRefusals });
        return platformOk(await execute(group));
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async list(): Promise<PlatformResult<readonly CheckpointEntry[]>> {
      try {
        const entries = await history.list(`${ROOT}/groups`);
        if (!entries.ok && entries.error.code === "not-found") return platformOk([]);
        const groups: CheckpointGroup[] = [];
        const problems: CheckpointProblem[] = [];
        for (const entry of unwrap(entries)) {
          const id = entry.name.endsWith(".json") ? entry.name.slice(0, -5) : entry.name;
          const deletable = entry.kind === "file" && entry.name.endsWith(".json") && idPattern.test(id);
          try {
            if (!deletable) throw new Error("Invalid recovery directory entry; inspect this path in the project files.");
            groups.push(await load(id));
          } catch (error) { problems.push({ id, path: `${ROOT}/groups/${entry.name}`, error: message(error), deletable }); }
        }
        return platformOk([...groups.sort((a, b) => a.time < b.time ? 1 : a.time > b.time ? -1 : a.id.localeCompare(b.id)), ...problems]);
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async ignoreHistory(): Promise<PlatformResult<void>> {
      try {
        const path = await canonical(".gitignore");
        const existing = await current(path);
        const text = existing === null ? "" : utf8Decode(existing);
        if (text.split(/\r?\n/).some((line) => line === "/.tkr-history/" || line === ".tkr-history/")) return platformOk(undefined);
        const group = await execute(await capture([{ path, bytes: utf8Encode(`${text}${text === "" || text.endsWith("\n") ? "" : "\n"}/.tkr-history/\n`) }], "before-wizard"));
        return group.files.every((file) => file.status === "written") ? platformOk(undefined) : platformError("io-error", group.files.find((file) => file.status !== "written")?.message ?? "Ignore update failed; see recovery.");
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async deleteGroup(id: string): Promise<PlatformResult<void>> {
      curationSessions.delete(id);
      registerCache.delete(id);
      try {
        if (!idPattern.test(id)) return platformError("invalid-path", "Invalid recovery group identity.");
        return await history.delete(manifestPath(id));
      } catch (error) { return platformError("io-error", message(error)); }
    },
  };
  const recover = async (
    id: string,
    operation: (id: string) => Promise<PlatformResult<CheckpointGroup>>,
  ): Promise<PlatformResult<CheckpointGroup>> => {
    let creationOnly: boolean;
    try {
      if (!idPattern.test(id)) throw new Error("Invalid recovery group identity.");
      const raw: unknown = JSON.parse(utf8Decode(unwrap(await history.read(manifestPath(id)))));
      const record = typeof raw === "object" && raw !== null ? raw : null;
      creationOnly = record !== null && "schema" in record && record.schema === 3
        && "writeMode" in record && record.writeMode === "create-only";
    } catch (error) { return platformError("io-error", message(error)); }
    const run = () => serial(() => operation(id));
    return creationOnly
      ? withTilesetProjectWriteLock(projectId, () => withSceneBuildProjectWrite(projectId, run))
      : run();
  };
  return {
    ...api,
    createOnly: (
      targets: readonly CheckpointTarget[],
      guard: (path: string, bytes: Uint8Array) => Promise<string | null>,
      isCurrent: (() => boolean) | null,
      creationPolicy: CheckpointCreationPolicy | null,
    ) => {
      const snapshot = targets.map((target) => ({
        path: target.path,
        bytes: target.bytes?.slice() ?? null,
        ...(target.expectedBefore === undefined ? {} : { expectedBefore: target.expectedBefore?.slice() ?? null }),
        ...(target.dependsOn === undefined ? {} : { dependsOn: [...target.dependsOn] }),
      }));
      return serial(() => api.createOnly(snapshot, guard, isCurrent, creationPolicy));
    },
    prepareCuration: (targets: readonly CurationCheckpointTarget[], owner: CurationOwner, authority: CurationPublicationAuthority) => {
      const snapshot = targets.map((target) => ({
        path: target.path,
        bytes: target.bytes?.slice() ?? null,
        expectedBefore: target.expectedBefore?.slice() ?? null,
        checkpointBefore: target.checkpointBefore?.slice() ?? null,
        ...(target.dependsOn === undefined ? {} : { dependsOn: [...target.dependsOn] }),
      }));
      const frozenOwner = { ...owner };
      return withTilesetProjectWriteLock(projectId, () => withSceneBuildProjectWrite(projectId,
        () => serial(() => api.prepareCuration(snapshot, frozenOwner, authority))));
    },
    publishCuration: (id: string, authority: CurationPublicationAuthority) =>
      withTilesetProjectWriteLock(projectId, () => withSceneBuildProjectWrite(projectId,
        () => serial(() => api.publishCuration(id, authority)))),
    curationProtection: (path: string) => serial(() => api.curationProtection(path)),
    begin: (paths: readonly string[], name?: string | null) => serial(() => api.begin(paths, name)),
    prepareScripts: (targets: readonly CheckpointTarget[], name: string, isCurrent?: () => boolean) => serial(() => api.prepareScripts(targets, name, isCurrent)),
    registerWritten: (id: string, path: string, bytes: Uint8Array | null) => serial(() => api.registerWritten(id, path, bytes)),
    apply: (id: string) => recover(id, api.apply),
    commit: (targets: readonly CheckpointTarget[]) => serial(() => api.commit(targets)),
    restoreTargets: (targets: readonly CheckpointTarget[], restores?: string | null, uncovered?: readonly CheckpointUncovered[]) => serial(() => api.restoreTargets(targets, restores, uncovered)),
    createNamedCheckpoint: (name: string, targets: readonly CheckpointTarget[], uncovered?: readonly CheckpointUncovered[]) => serial(() => api.createNamedCheckpoint(name, targets, uncovered)),
    preview: (id: string, path: string, version?: "before" | "after") => serial(() => api.preview(id, path, version)),
    retry: (id: string) => recover(id, api.retry),
    restore: (id: string, options?: RestoreOptions) => serial(() => api.restore(id, options)),
    list: () => serial(() => api.list()),
    deleteGroup: (id: string) => serial(() => api.deleteGroup(id)),
    ignoreHistory: () => serial(() => api.ignoreHistory()),
  };
}
export type CheckpointGroups = ReturnType<typeof createCheckpointGroups>;
