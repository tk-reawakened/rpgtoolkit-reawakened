import { foldPath, readTileset, utf8Decode, utf8Encode, writeTileset } from "@tk-reawakened/core";
import { platformError, platformOk, type FileSystemService, type PlatformResult } from "@tk-reawakened/platform-services";
import type { HistoryWriteContext } from "./document-history.ts";

type RetainedSlots = readonly [first: number, last: number];

/** docs/spec/editor-animation-authoring.md#persistent-checkpoint-groups */
export interface CheckpointFile {
  path: string;
  before: string | null;
  after: string | null;
  status: "pending" | "writing" | "written" | "failed" | "already-as-wanted" | "kept-uncertain" | "kept-changed" | "uncovered";
  message: string | null;
  /** Files that must already be at their recorded after-version before this file is safe to write. */
  dependsOn?: string[];
  /** Newer one-based tile slots kept when older pixels are restored. */
  retainedSlots?: RetainedSlots;
}
export interface CheckpointUncovered { readonly path: string; readonly reason: "type" | "size"; readonly size: number }
export interface CheckpointGroup {
  schema: 1 | 2;
  id: string;
  reason: "before-wizard" | "before-script" | "before-restore" | "named";
  time: string;
  name: string | null;
  restores: string | null;
  files: CheckpointFile[];
  uncovered: CheckpointUncovered[];
}
/** A directory entry that cannot supply trustworthy group metadata. Never usable for retry or restore. */
export interface CheckpointProblem {
  readonly id: string;
  readonly path: string;
  readonly error: string;
  readonly deletable: boolean;
}
export type CheckpointEntry = CheckpointGroup | CheckpointProblem;
export interface CheckpointTarget { readonly path: string; readonly bytes: Uint8Array | null; readonly expectedBefore?: Uint8Array | null; readonly dependsOn?: readonly string[] }
export interface CheckpointEnvironment {
  readonly fs: FileSystemService;
  /** Optional history location; project paths still use `fs`, only `.tkr-history` is written here. */
  readonly storage?: Pick<FileSystemService, "read" | "write" | "createFolder" | "list" | "delete">;
  readonly projectId: string;
  readonly hash: (bytes: Uint8Array) => Promise<string>;
  readonly newId: () => string;
  readonly time: () => string;
  /** Refuse unsafe open-document replacement/removal. Called before capture and again before every target write. */
  readonly guard: (path: string, removing: boolean, intended?: Uint8Array | null, context?: { readonly discardHistory?: boolean }) => Promise<string | null>;
  readonly consent: (paths: readonly string[], purpose?: "reviewed-scripts") => Promise<boolean>;
  /** Read authoritative open-document state instead of stale bytes on disk. */
  readonly current?: (path: string) => Promise<Uint8Array | null>;
  /** A host may route an authoritative open document through accepted edits and normal save. */
  readonly write?: (path: string, bytes: Uint8Array | null, context: HistoryWriteContext) => Promise<PlatformResult<void>>;
}
const ROOT = ".tkr-history";
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-zA-Z0-9-]+$/;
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
type CaptureTarget = CheckpointTarget | { readonly path: string; readonly noOp: RestoreNoOp; readonly dependsOn?: readonly string[]; readonly receipt?: CheckpointReceipt };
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
function requireCurrentProject(isCurrent: (() => boolean) | undefined): void {
  if (isCurrent?.() === false) throw new Error("The selected project changed; no further files were written.");
}

const projectOperations = new WeakMap<FileSystemService, Map<string, Promise<void>>>();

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
  const ensureHistory = async (path: string): Promise<void> => { unwrap(await history.createFolder(path)); };
  const captureManifest = async (group: CheckpointGroup, isCurrent?: () => boolean): Promise<void> => {
    requireCurrentProject(isCurrent);
    await ensureHistory(`${ROOT}/groups`);
    requireCurrentProject(isCurrent);
    unwrap(await history.write(manifestPath(group.id), utf8Encode(JSON.stringify(group))));
  };
  const persist = async (group: CheckpointGroup): Promise<void> => {
    const directory = `${ROOT}/progress/${group.id}`;
    await ensureHistory(directory);
    const entries = await history.list(directory);
    if (!entries.ok && entries.error.code !== "not-found") throw new Error(entries.error.message);
    const numbers = entries.ok ? entries.value.map((entry) => Number(entry.name.replace(/\.json$/, ""))).filter(Number.isSafeInteger) : [];
    const next = Math.max(0, ...numbers) + 1;
    // Append, never overwrite capture or earlier progress. A torn later record cannot destroy recovery.
    unwrap(await history.write(`${directory}/${next}.json`, utf8Encode(JSON.stringify(group))));
  };
  const store = async (bytes: Uint8Array, isCurrent?: () => boolean): Promise<string> => {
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
  const savedCurrent = async (path: string): Promise<Uint8Array | null> => {
    const read = await fs.readProject(projectId, path);
    if (read.ok) return read.value;
    if (read.error.code === "not-found") return null;
    throw new Error(read.error.message);
  };
  const currentHash = async (path: string): Promise<string | null> => { const bytes = await current(path); return bytes === null ? null : hash(bytes); };
  const diskHash = async (path: string): Promise<string | null> => {
    const bytes = await savedCurrent(path);
    return bytes === null ? null : hash(bytes);
  };
  const load = async (id: string): Promise<CheckpointGroup> => {
    if (!idPattern.test(id)) throw new Error("Invalid recovery group identity.");
    const value: unknown = JSON.parse(utf8Decode(unwrap(await history.read(manifestPath(id)))));
    if (typeof value !== "object" || value === null) throw new Error("Invalid recovery manifest.");
    const raw = value as Partial<CheckpointGroup>;
    const group: CheckpointGroup = { ...raw, name: raw.name ?? null, restores: raw.restores ?? null, uncovered: raw.uncovered ?? [] } as CheckpointGroup;
    if ((group.schema !== 1 && group.schema !== 2) || group.id !== id || !["before-wizard", "before-script", "before-restore", "named"].includes(group.reason) || typeof group.time !== "string"
      || !(group.name === null || typeof group.name === "string") || !(group.restores === null || typeof group.restores === "string")
      || !Array.isArray(group.files) || (group.files.length === 0 && group.reason !== "named") || !Array.isArray(group.uncovered)) throw new Error("Invalid recovery manifest.");
    const seen = new Set<string>();
    for (const file of group.files) {
      if (typeof file !== "object" || file === null || typeof file.path !== "string" || !validPath(file.path)
        || ![file.before, file.after].every((key) => key === null || typeof key === "string" && digestPattern.test(key))
        || (file.retainedSlots !== undefined && !describesSlots(file.retainedSlots))
        || (file.dependsOn !== undefined && (!Array.isArray(file.dependsOn) || file.dependsOn.some((path) => typeof path !== "string" || !validPath(path))))
        || !["pending", "writing", "written", "failed", "already-as-wanted", "kept-uncertain", "kept-changed", "uncovered"].includes(file.status)
        || !(file.message === null || typeof file.message === "string") || seen.has(foldPath(file.path))) throw new Error("Invalid recovery manifest entry.");
      seen.add(foldPath(file.path));
    }
    if (group.schema === 1 && group.files.some((file) => "dependsOn" in file)
      || group.schema === 2 && !group.files.some((file) => (file.dependsOn?.length ?? 0) > 0)) throw new Error("Invalid recovery manifest schema for checkpoint dependencies.");
    for (const file of group.uncovered) {
      if (typeof file !== "object" || file === null || typeof file.path !== "string" || !validPath(file.path)
        || !["type", "size"].includes(file.reason) || !Number.isSafeInteger(file.size) || file.size < 0) throw new Error("Invalid uncovered checkpoint entry.");
    }
    const progress = await history.list(`${ROOT}/progress/${id}`);
    if (!progress.ok && progress.error.code !== "not-found") throw new Error(progress.error.message);
    if (progress.ok) {
      const records = progress.value.filter((entry) => entry.kind === "file" && /^\d+\.json$/.test(entry.name)).sort((a, b) => Number(b.name.slice(0, -5)) - Number(a.name.slice(0, -5)));
      for (const record of records) {
        const bytes = await history.read(`${ROOT}/progress/${id}/${record.name}`);
        if (!bytes.ok) continue;
        try {
          const update = JSON.parse(utf8Decode(bytes.value)) as CheckpointGroup;
          if (update.schema !== group.schema || update.id !== id || !Array.isArray(update.files) || update.files.length !== group.files.length) continue;
          if (!update.files.every((file, i) => (group.schema !== 1 || !("dependsOn" in file))
            && file.path === group.files[i]!.path && file.before === group.files[i]!.before
            && (file.after === null || digestPattern.test(file.after))
            && (group.reason === "before-wizard" || file.after === group.files[i]!.after)
            && JSON.stringify(file.dependsOn ?? []) === JSON.stringify(group.files[i]!.dependsOn ?? [])
            && file.retainedSlots?.[0] === group.files[i]!.retainedSlots?.[0]
            && file.retainedSlots?.[1] === group.files[i]!.retainedSlots?.[1]
            && ["pending", "writing", "written", "failed", "already-as-wanted", "kept-uncertain", "kept-changed", "uncovered"].includes(file.status)
            && (group.reason !== "before-restore" || !notRestored(group.files[i]!) || file.status === group.files[i]!.status)
            && (file.message === null || typeof file.message === "string"))) continue;
          group.files = update.files;
          break;
        } catch { /* A partial progress record leaves the preceding durable record authoritative. */ }
      }
    }
    return group;
  };
  const capture = async (targets: readonly CaptureTarget[], reason: CheckpointGroup["reason"], options: {
    readonly name?: string | null;
    readonly restores?: string | null;
    readonly uncovered?: readonly CheckpointUncovered[];
    readonly isolateRefusals?: boolean;
  } = {}, isCurrent?: () => boolean): Promise<CheckpointGroup> => {
    if (targets.length === 0 && reason !== "named") throw new Error("A checkpoint needs at least one destination.");
    const seen = new Set<string>();
    const restoring = reason === "before-restore";
    const prepared: { path: string; before: Uint8Array | null; after: Uint8Array | null; noOp: RestoreNoOp | null; dependsOn: string[]; retainedSlots?: RetainedSlots }[] = [];
    const discardHistory = targets.some((target) => (target.dependsOn?.length ?? 0) > 0);
    for (const target of targets) {
      if (seen.has(foldPath(target.path))) throw new Error(`Duplicate destination: ${target.path}`);
      seen.add(foldPath(target.path));
      const dependsOn = "dependsOn" in target ? await Promise.all((target.dependsOn ?? []).map((dependency) => canonical(dependency))) : [];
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
      if (reason === "before-script" && path !== target.path) throw new Error(spellingChanged(target.path, path));
      // Pre-save checkpoints compare persisted bytes instead of an editor's deliberately dirty buffer.
      const before = reason === "named" && "expectedBefore" in target ? await savedCurrent(path) : await current(path);
      const changed = "expectedBefore" in target && !sameBytes(before, target.expectedBefore);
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
        : reason !== "named" && !sameBytes(before, bytes) ? await env.guard(path, bytes === null, bytes, discardHistory ? { discardHistory: true } : undefined) : null;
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
    requireCurrentProject(isCurrent);
    if (reason === "before-script" ? !await env.consent(collisions, "reviewed-scripts")
      : reason === "before-wizard" && collisions.length > 0 && !await env.consent(collisions)) {
      throw new Error("Cancelled; no target files changed.");
    }
    requireCurrentProject(isCurrent);
    const id = env.newId();
    if (!idPattern.test(id)) throw new Error("Invalid new checkpoint identity.");
    const known = await history.read(manifestPath(id));
    if (known.ok || known.error.code !== "not-found") throw new Error("Could not reserve a new checkpoint identity.");
    const group: CheckpointGroup = {
      schema: prepared.some((file) => file.dependsOn.length > 0) ? 2 : 1,
      id, reason, time: env.time(), name: options.name ?? null, restores: options.restores ?? null,
      files: [], uncovered: [...(options.uncovered ?? [])],
    };
    for (const file of prepared) group.files.push({
      path: file.path,
      before: file.before === null ? null : await store(file.before, isCurrent),
      after: file.after === null ? null : await store(file.after, isCurrent),
      status: file.noOp?.status ?? (reason === "named" ? "written" : "pending"),
      message: file.noOp?.message ?? null,
      ...(file.dependsOn.length === 0 ? {} : { dependsOn: file.dependsOn }),
      ...(file.retainedSlots === undefined ? {} : { retainedSlots: file.retainedSlots }),
    });
    await captureManifest(group, isCurrent);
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
  const prerequisitesReady = async (group: CheckpointGroup, file: CheckpointFile): Promise<string | null> => {
    for (const path of file.dependsOn ?? []) {
      const prerequisite = group.files.find((candidate) => foldPath(candidate.path) === foldPath(path));
      if (prerequisite === undefined || prerequisite.status !== "written" && prerequisite.status !== "already-as-wanted"
        || await canonical(path) !== prerequisite.path || await diskHash(path) !== prerequisite.after) {
        return `${file.path} depends on ${path}, which is not at the checkpoint's recorded version.`;
      }
    }
    return null;
  };
  const execute = async (group: CheckpointGroup): Promise<CheckpointGroup> => {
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
          await persist(group);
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
        await persist(group);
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
        if (env.write !== undefined) unwrap(await env.write(file.path, bytes, {
          groupId: group.id,
          expected,
          ...ordered,
        }));
        else if (bytes !== null) unwrap(await fs.writeProject(projectId, file.path, bytes));
        else if (now !== null) unwrap(await fs.deleteProject(projectId, file.path));
        file.status = "written";
        file.message = file.retainedSlots !== undefined ? `Restored earlier pixels. ${keptSlots(file.retainedSlots)}`
          : group.reason === "before-restore" ? "Restored" : "Written";
        await persist(group);
      } catch (error) {
        file.status = "failed";
        file.message = message(error);
        try { await persist(group); } catch (historyError) { file.message += `; recovery progress could not be saved: ${message(historyError)}`; }
        if (group.reason !== "before-restore") break;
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
    async registerWritten(id: string, path: string, bytes: Uint8Array | null): Promise<PlatformResult<CheckpointGroup>> {
      try {
        const group = await load(id);
        if (group.reason !== "before-wizard" && group.reason !== "before-script") throw new Error(`Checkpoint group ${id} does not accept wizard writes.`);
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
        file.message = "Written";
        await persist(group);
        return platformOk(group);
      } catch (error) { return platformError("io-error", message(error)); }
    },
    async apply(id: string): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await execute(await load(id))); } catch (error) { return platformError("io-error", message(error)); }
    },
    async commit(targets: readonly CheckpointTarget[]): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await execute(await capture(targets, "before-wizard"))); } catch (error) { return platformError("io-error", message(error)); }
    },
    async restoreTargets(targets: readonly CheckpointTarget[], restores: string | null = null, uncovered: readonly CheckpointUncovered[] = []): Promise<PlatformResult<CheckpointGroup>> {
      try { return platformOk(await execute(await capture(targets, "before-restore", { restores, uncovered }))); }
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
        const isolateRefusals = source.reason === "before-script";
        const only = options.only === undefined ? null : new Set(options.only.map(foldPath));
        const deleteUncertain = new Set(options.deleteUncertain?.map(foldPath) ?? []);
        const selected = restoreOrder(source.files.filter((file) => only === null || only.has(foldPath(file.path))), source);
        if (selected.length === 0) throw new Error("No checkpoint files were selected for restore.");
        if (source.schema === 2 && selected.length !== source.files.length) {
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
      try {
        if (!idPattern.test(id)) return platformError("invalid-path", "Invalid recovery group identity.");
        return await history.delete(manifestPath(id));
      } catch (error) { return platformError("io-error", message(error)); }
    },
  };
  return {
    ...api,
    begin: (paths: readonly string[], name?: string | null) => serial(() => api.begin(paths, name)),
    prepareScripts: (targets: readonly CheckpointTarget[], name: string, isCurrent?: () => boolean) => serial(() => api.prepareScripts(targets, name, isCurrent)),
    registerWritten: (id: string, path: string, bytes: Uint8Array | null) => serial(() => api.registerWritten(id, path, bytes)),
    apply: (id: string) => serial(() => api.apply(id)),
    commit: (targets: readonly CheckpointTarget[]) => serial(() => api.commit(targets)),
    restoreTargets: (targets: readonly CheckpointTarget[], restores?: string | null, uncovered?: readonly CheckpointUncovered[]) => serial(() => api.restoreTargets(targets, restores, uncovered)),
    createNamedCheckpoint: (name: string, targets: readonly CheckpointTarget[], uncovered?: readonly CheckpointUncovered[]) => serial(() => api.createNamedCheckpoint(name, targets, uncovered)),
    preview: (id: string, path: string, version?: "before" | "after") => serial(() => api.preview(id, path, version)),
    retry: (id: string) => serial(() => api.retry(id)),
    restore: (id: string, options?: RestoreOptions) => serial(() => api.restore(id, options)),
    list: () => serial(() => api.list()),
    deleteGroup: (id: string) => serial(() => api.deleteGroup(id)),
    ignoreHistory: () => serial(() => api.ignoreHistory()),
  };
}
export type CheckpointGroups = ReturnType<typeof createCheckpointGroups>;
