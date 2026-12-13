import { utf8Decode, utf8Encode } from "@tk-reawakened/core";
import { platformError, type DirectoryEntry, type FileSystemService, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { sha256Hex, type DocumentHistoryStore, type HistoryLocation } from "./document-history.ts";

/** Ownership and recovery: docs/spec/formats/native-scene.md, build rules 6–7. */
export interface SceneBuildProvenance {
  readonly generator: string;
  readonly version: string;
  readonly binding: string;
  readonly inputs: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[];
}
export interface SceneBuildRecordV2 {
  readonly version: 2;
  readonly scene: string;
  readonly producer: string;
  readonly output: string;
  readonly sha256: string;
}
export interface SceneBuildRecord {
  readonly version: 3;
  readonly scene: string;
  readonly producer: string;
  readonly output: string;
  readonly sha256: string;
  readonly provenanceHash: string | null;
}
export interface SceneBuildInputManifest {
  readonly producer: string;
  readonly generator: string;
  readonly version: string;
  readonly binding: string;
  readonly inputs: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[];
}

export interface SceneBuildOwnershipReader {
  readonly location: HistoryLocation;
  readRecord(output: string): Promise<PlatformResult<Uint8Array | null>>;
  isPending(output: string): Promise<PlatformResult<boolean>>;
  readManifest(hash: string): Promise<PlatformResult<Uint8Array | null>>;
}

/**
 * Storage is separate from the scene. Pending markers must be durable and independently stored from records: a
 * successful marker makes an old record untrusted until clearPending succeeds, including after a restart.
 */
type Verification = { readonly ok: true } | { readonly ok: false; readonly message: string };
export interface SceneBuildOwnershipStorage extends SceneBuildOwnershipReader {
  markPending(output: string, guard: (() => Verification) | null): Promise<PlatformResult<void>>;
  writeRecord(output: string, record: Uint8Array, guard: (() => Verification) | null): Promise<PlatformResult<void>>;
  writeManifest(hash: string, manifest: Uint8Array, guard: (() => Verification) | null): Promise<PlatformResult<void>>;
  clearPending(output: string, guard: (() => Verification) | null): Promise<PlatformResult<void>>;
}

type ReaderFs = Pick<FileSystemService, "read">;
type StorageFs = Pick<FileSystemService, "read" | "write" | "delete">;
const foldedHash = async (path: string): Promise<string> =>
  sha256Hex(utf8Encode(path.replace(/[A-Z]/g, (c) => c.toLowerCase())));

export function createSceneBuildOwnershipReader(fs: ReaderFs, location: HistoryLocation = {
  kind: "project-folder", description: "Project-local scene build history",
}): SceneBuildOwnershipReader {
  const recordPath = async (output: string): Promise<string> => `.tkr-history/scene-build/${await foldedHash(output)}.json`;
  const manifestPath = (hash: string): string => `.tkr-history/scene-build/inputs/${hash}.json`;
  return {
    location,
    async readRecord(output) {
      const result = await fs.read(await recordPath(output));
      return !result.ok && result.error.code === "not-found" ? { ok: true, value: null } : result;
    },
    async isPending(output) {
      const result = await fs.read(`.tkr-history/scene-build/${await foldedHash(output)}.pending`);
      if (result.ok) return { ok: true, value: true };
      return result.error.code === "not-found" ? { ok: true, value: false } : result;
    },
    async readManifest(hash) {
      if (!validDigest(hash)) return platformError("invalid-path", "Managed input manifest hash must be lowercase SHA-256.");
      const result = await fs.read(manifestPath(hash));
      return !result.ok && result.error.code === "not-found" ? { ok: true, value: null } : result;
    },
  };
}

/** Project-local by default; a host or session filesystem may be passed with its truthful location. */
export function createSceneBuildOwnershipStorage(fs: StorageFs, location: HistoryLocation = {
  kind: "project-folder", description: "Project-local scene build history",
}): SceneBuildOwnershipStorage {
  const reader = createSceneBuildOwnershipReader(fs, location);
  const recordPath = async (output: string): Promise<string> => `.tkr-history/scene-build/${await foldedHash(output)}.json`;
  const pendingPath = async (output: string): Promise<string> => `.tkr-history/scene-build/${await foldedHash(output)}.pending`;
  const manifestPath = (hash: string): string => `.tkr-history/scene-build/inputs/${hash}.json`;
  return {
    ...reader,
    async markPending(output, guard) {
      const path = await pendingPath(output);
      const verified = verifyStoragePublication(guard);
      return verified.ok ? fs.write(path, utf8Encode("pending\n")) : verified;
    },
    async writeRecord(output, record, guard) {
      const path = await recordPath(output);
      const verified = verifyStoragePublication(guard);
      return verified.ok ? fs.write(path, record) : verified;
    },
    async writeManifest(hash, manifest, guard) {
      if (!validDigest(hash)) return platformError("invalid-path", "Managed input manifest hash must be lowercase SHA-256.");
      const path = manifestPath(hash);
      const verified = verifyStoragePublication(guard);
      return verified.ok ? fs.write(path, manifest) : verified;
    },
    async clearPending(output, guard) {
      const path = await pendingPath(output);
      const verified = verifyStoragePublication(guard);
      return verified.ok ? fs.delete(path) : verified;
    },
  };
}


/**
 * One planned build output. `producer` names the document that produces `path`; omission means the scene itself, so a
 * generated pack image stays scene-owned while a shared tileset output names its tileset.
 */
export interface SceneBuildOutput {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly producer?: string;
  readonly provenance: SceneBuildProvenance | null;
}
type SnapshotSceneBuildOutput = Omit<SceneBuildOutput, "provenance"> & {
  readonly provenance: SceneBuildInputManifest | null;
};
export type SceneBuildConflictKind = "unowned" | "modified" | "missing" | "owner-mismatch" | "untrusted" | "stale";
export interface SceneBuildConflict { readonly path: string; readonly kind: SceneBuildConflictKind; readonly message: string }
export interface SceneBuildObservation {
  readonly path: string;
  /** The existing spelling this output resolves to, which is what a write addresses. */
  readonly resolvedPath: string;
  readonly producer: string;
  readonly plannedHash: string;
  readonly currentHash: string | null;
  readonly recordHash: string | null;
  readonly record: SceneBuildRecord | SceneBuildRecordV2 | null;
  readonly pending: boolean;
  readonly skipReason: "unchanged" | "shared" | null;
  readonly provenanceHash: string | null;
}
export interface SceneBuildCheck {
  readonly scene: string;
  readonly observations: readonly SceneBuildObservation[];
  readonly conflicts: readonly SceneBuildConflict[];
}
export type SceneBuildCheckResult = { readonly ok: true; readonly check: SceneBuildCheck } | { readonly ok: false; readonly message: string };
export interface SceneBuildWriteOutcome {
  readonly path: string;
  readonly status: "written" | "unchanged" | "shared" | "file-failed" | "record-failed" | "not-written";
  readonly message: string;
}
export type SceneBuildWriteResult =
  | { readonly ok: true; readonly outcomes: readonly SceneBuildWriteOutcome[] }
  | { readonly ok: false; readonly message: string; readonly outcomes: readonly SceneBuildWriteOutcome[] };


const fold = (path: string): string => path.replace(/[A-Z]/g, (c) => c.toLowerCase());
const validPath = (path: string): boolean => path.length > 0 && !path.startsWith("/") && !path.includes("\\") && path.split("/").every((p) => p !== "" && p !== "." && p !== "..");
const validDigest = (digest: unknown): digest is string => typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest);
const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);
function verifyStoragePublication(guard: (() => Verification) | null): PlatformResult<void> {
  if (guard === null) return { ok: true, value: undefined };
  try {
    const result = guard();
    return result.ok ? { ok: true, value: undefined } : platformError("io-error", result.message);
  } catch (error) {
    return platformError("io-error", `Could not verify scene publication state: ${String(error)}`);
  }
}

function canonicalManifest(provenance: SceneBuildProvenance, producer: string): SceneBuildInputManifest | null {
  if (typeof provenance !== "object" || provenance === null ||
      typeof provenance.generator !== "string" || provenance.generator.length === 0 ||
      typeof provenance.version !== "string" || provenance.version.length === 0 ||
      typeof provenance.binding !== "string" || provenance.binding.length === 0 || !validPath(producer) ||
      producer.includes(":") || /[\u0000-\u001f\u007f]/.test(producer) ||
      !Array.isArray(provenance.inputs) || provenance.inputs.length === 0) return null;
  const inputs: { path: string; sha256: string; byteLength: number }[] = [];
  for (const value of provenance.inputs as readonly unknown[]) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const input = value as Record<string, unknown>;
    if (typeof input.path !== "string" || !validPath(input.path) || input.path.includes(":") ||
        /[\u0000-\u001f\u007f]/.test(input.path) || !validDigest(input.sha256) ||
        typeof input.byteLength !== "number" || !Number.isSafeInteger(input.byteLength) || input.byteLength < 0) return null;
    inputs.push({ path: input.path, sha256: input.sha256, byteLength: input.byteLength });
  }
  inputs.sort((a, b) => fold(a.path) < fold(b.path) ? -1 : fold(a.path) > fold(b.path) ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  for (let index = 1; index < inputs.length; index += 1) {
    if (fold(inputs[index - 1]!.path) === fold(inputs[index]!.path)) return null;
  }
  return { producer, generator: provenance.generator, version: provenance.version, binding: provenance.binding, inputs };
}

function snapshotProvenance(
  provenance: SceneBuildProvenance | null | undefined,
  producer: string,
  cache: WeakMap<object, Map<string, SceneBuildInputManifest | null>>,
): SceneBuildInputManifest | null {
  if (provenance == null || typeof provenance !== "object") return null;
  let byProducer = cache.get(provenance);
  if (byProducer === undefined) {
    byProducer = new Map();
    cache.set(provenance, byProducer);
  }
  if (byProducer.has(producer)) return byProducer.get(producer) ?? null;
  const snapshot = canonicalManifest(provenance, producer);
  byProducer.set(producer, snapshot);
  return snapshot;
}

async function manifestBytesAndHash(manifest: SceneBuildInputManifest): Promise<{ bytes: Uint8Array; hash: string }> {
  const bytes = utf8Encode(`${JSON.stringify(manifest)}\n`);
  return { bytes, hash: await sha256Hex(bytes) };
}
function parseRecord(bytes: Uint8Array | null): SceneBuildRecord | SceneBuildRecordV2 | null {
  if (bytes === null) return null;
  try {
    const value: unknown = JSON.parse(utf8Decode(bytes));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    if (typeof item.scene !== "string" || !validPath(item.scene) || typeof item.producer !== "string" || !validPath(item.producer) ||
        typeof item.output !== "string" || !validPath(item.output) || !validDigest(item.sha256)) return null;
    if (item.version === 2) return { version: 2, scene: item.scene, producer: item.producer, output: item.output, sha256: item.sha256 };
    if (item.version === 3 && (item.provenanceHash === null || validDigest(item.provenanceHash))) {
      return { version: 3, scene: item.scene, producer: item.producer, output: item.output, sha256: item.sha256, provenanceHash: item.provenanceHash };
    }
    return null;
  } catch { return null; }
}

// Explicit project identities coordinate separate wrappers; otherwise weakly key queues by filesystem identity.
const projectQueues = new Map<string, Promise<void>>();
const filesystemQueues = new WeakMap<object, Promise<void>>();
export async function withSceneBuildProjectWrite<T>(key: string | object, action: () => Promise<T>): Promise<T> {
  const previous = (typeof key === "string" ? projectQueues.get(key) : filesystemQueues.get(key)) ?? Promise.resolve();
  const run = previous.then(action);
  const settled = run.then(() => undefined, () => undefined);
  if (typeof key === "string") projectQueues.set(key, settled);
  else filesystemQueues.set(key, settled);
  try { return await run; }
  finally { if (typeof key === "string" && projectQueues.get(key) === settled) projectQueues.delete(key); }
}

async function resolvePath(
  fs: Pick<FileSystemService, "read"> & Partial<Pick<FileSystemService, "list" | "listProject">>,
  path: string,
  projectId?: string,
  signal?: ReadSignal,
): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
  if (!validPath(path)) return { ok: false, message: `Invalid project path: ${path}` };
  if (fs.list === undefined && (projectId === undefined || fs.listProject === undefined)) return { ok: true, path };
  const parts = path.split("/");
  let parent = "";
  for (let index = 0; index < parts.length; index += 1) {
    if (signal?.aborted) return { ok: false, message: "Managed freshness verification was cancelled." };
    const listing = projectId === undefined
      ? await fs.list!(parent)
      : await fs.listProject!(projectId, parent);
    if (signal?.aborted) return { ok: false, message: "Managed freshness verification was cancelled." };
    if (!listing.ok) {
      if (listing.error.code === "not-found") return { ok: true, path: [parent, ...parts.slice(index)].filter(Boolean).join("/") };
      return { ok: false, message: `Cannot list ${parent || "project root"}: ${listing.error.message}` };
    }
    const matches = listing.value.filter((entry) => fold(entry.name) === fold(parts[index]!));
    if (matches.length > 1) return { ok: false, message: `Case-insensitive path is ambiguous: ${path}` };
    const match = matches[0];
    if (match === undefined) return { ok: true, path: [parent, ...parts.slice(index)].filter(Boolean).join("/") };
    if (match.kind === "link" || (index < parts.length - 1 && match.kind !== "directory") || (index === parts.length - 1 && match.kind !== "file")) {
      return { ok: false, message: `Cannot safely resolve output path: ${path}` };
    }
    parent = parent ? `${parent}/${match.name}` : match.name;
  }
  return { ok: true, path: parent };
}
async function resolveProjectPresence(
  fs: Pick<FileSystemService, "listProject">,
  projectId: string,
  path: string,
  signal: ReadSignal | null,
): Promise<
  | { readonly ok: true; readonly present: false; readonly path: null; readonly kind: null }
  | { readonly ok: true; readonly present: true; readonly path: string; readonly kind: DirectoryEntry["kind"] }
  | { readonly ok: false; readonly message: string }
> {
  const parts = path.split("/");
  let parent = "";
  for (let index = 0; index < parts.length; index += 1) {
    if (signal?.aborted) return { ok: false, message: "Managed freshness verification was cancelled." };
    const listing = await fs.listProject(projectId, parent);
    if (signal?.aborted) return { ok: false, message: "Managed freshness verification was cancelled." };
    if (!listing.ok) {
      if (listing.error.code === "not-found") return { ok: true, present: false, path: null, kind: null };
      return { ok: false, message: `Cannot list ${parent || "project root"}: ${listing.error.message}` };
    }
    const matches = listing.value.filter((entry) => fold(entry.name) === fold(parts[index]!));
    if (matches.length > 1) return { ok: false, message: `Case-insensitive path is ambiguous: ${path}` };
    const match = matches[0];
    if (match === undefined) return { ok: true, present: false, path: null, kind: null };
    if (index === parts.length - 1) {
      return { ok: true, present: true, path: parent ? `${parent}/${match.name}` : match.name, kind: match.kind };
    }
    if (match.kind !== "directory") return { ok: true, present: false, path: null, kind: null };
    parent = parent ? `${parent}/${match.name}` : match.name;
  }
  return { ok: true, present: false, path: null, kind: null };
}
export type SceneBuildOutputInspection = {
  readonly path: string;
  readonly record: SceneBuildRecord | SceneBuildRecordV2 | null;
  readonly recordBytes: Uint8Array | null;
  readonly exists: boolean;
  readonly kind: DirectoryEntry["kind"] | null;
  readonly pending: boolean;
};

/** Metadata-only ownership evidence shared by build review and curation. */
export async function inspectSceneBuildOutput(options: {
  readonly fs: Pick<FileSystemService, "read"> & Partial<Pick<FileSystemService, "list" | "listProject">>;
  readonly storage: SceneBuildOwnershipReader;
  readonly projectId?: string;
  readonly output: string;
}): Promise<{ readonly ok: true; readonly inspection: SceneBuildOutputInspection } | { readonly ok: false; readonly message: string }> {
  const { fs, storage, projectId, output } = options;
  const resolved = await resolvePath(fs, output, fs.listProject === undefined ? undefined : projectId);
  if (!resolved.ok) return resolved;
  const presenceFs = projectId !== undefined && fs.listProject !== undefined
    ? { listProject: fs.listProject.bind(fs) }
    : fs.list === undefined ? null : { listProject: async (_projectId: string, path: string) => fs.list!(path) };
  if (presenceFs === null) return { ok: false, message: "Cannot verify generated-output path without project listing." };
  const file = await resolveProjectPresence(presenceFs, projectId ?? "project", resolved.path, null);
  if (!file.ok) return file;
  if (file.present && (file.path !== resolved.path || file.kind !== "file")) {
    return { ok: false, message: `Cannot safely resolve output path: ${output}` };
  }
  const raw = await storage.readRecord(resolved.path);
  if (!raw.ok) return { ok: false, message: `Cannot read ownership of ${output}: ${raw.error.message}` };
  const exactPending = await storage.isPending(resolved.path);
  if (!exactPending.ok) return { ok: false, message: `Cannot check ownership of ${output}: ${exactPending.error.message}` };
  let aliasedPending = false;
  if (storage.location.kind === "project-folder") {
    const hash = await foldedHash(resolved.path);
    const markerPath = `.tkr-history/scene-build/${hash}.pending`;
    const marker = await resolveProjectPresence(presenceFs, projectId ?? "project", markerPath, null);
    if (!marker.ok) return marker;
    aliasedPending = marker.present && (marker.path !== markerPath || marker.kind !== "file");
  }
  return {
    ok: true,
    inspection: {
      path: resolved.path, record: parseRecord(raw.value), recordBytes: raw.value,
      exists: file.present, kind: file.kind, pending: exactPending.value || aliasedPending,
    },
  };
}

async function cancellable<T>(signal: ReadSignal, operation: () => Promise<T>): Promise<{ readonly cancelled: true } | { readonly cancelled: false; readonly value: T }> {
  if (signal.aborted) return { cancelled: true };
  const value = await operation();
  return signal.aborted ? { cancelled: true } : { cancelled: false, value };
}

export async function verifySceneBuildFreshness(options: {
  readonly projectId: string;
  readonly signal: ReadSignal;
  readonly fs: Pick<FileSystemService, "read" | "list" | "listProject" | "readProjectBounded">;
  readonly storage: SceneBuildOwnershipReader;
}, scene: string, outputs: readonly Omit<SceneBuildOutput, "bytes">[]): Promise<
  | { readonly ok: true; readonly expectedFiles: readonly { readonly path: string; readonly sha256: string | null; readonly readLimit: number | null }[] }
  | { readonly ok: false; readonly message: string }
> {
  if (!validPath(scene) || !options.projectId) return { ok: false, message: "The scene path and project identity must be valid." };
  const { fs, storage, projectId, signal } = options;
  const cancelled = (): { readonly ok: false; readonly message: string } => ({ ok: false, message: "Managed freshness verification was cancelled." });
  const provenanceCache = new WeakMap<object, Map<string, SceneBuildInputManifest | null>>();
  const snapshots: { readonly path: string; readonly producer: string; readonly provenance: SceneBuildInputManifest | null }[] = [];
  for (const borrowed of outputs) {
    if (borrowed.provenance == null) {
      snapshots.push({ path: borrowed.path, producer: borrowed.producer ?? scene, provenance: null });
      continue;
    }
    const producer = borrowed.producer ?? scene;
    const provenance = snapshotProvenance(borrowed.provenance, producer, provenanceCache);
    if (provenance === null) return { ok: false, message: `Invalid managed provenance for ${borrowed.path}.` };
    snapshots.push({ path: borrowed.path, producer, provenance });
  }
  if (!snapshots.some(({ provenance }) => provenance !== null)) return { ok: true, expectedFiles: [] };
  if (storage.location.kind !== "project-folder") {
    return { ok: false, message: "Managed build ownership is not stored in the project and cannot be frozen for freshness verification." };
  }

  const encodedManifests = new WeakMap<object, Promise<{ readonly bytes: Uint8Array; readonly hash: string }>>();
  const verifiedManifests = new Map<string, Promise<Uint8Array | null>>();
  const inputEvidence = new Map<string, Promise<{ readonly path: string; readonly byteLength: number; readonly sha256: string } | null>>();
  const expectedFiles = new Map<string, { readonly path: string; readonly sha256: string | null; readonly readLimit: number | null }>();
  const addExpectedFile = (file: { readonly path: string; readonly sha256: string | null; readonly readLimit: number | null }): boolean => {
    const key = fold(file.path);
    const previous = expectedFiles.get(key);
    if (previous !== undefined) return previous.path === file.path && previous.sha256 === file.sha256 && previous.readLimit === file.readLimit;
    expectedFiles.set(key, file);
    return true;
  };
  const readInput = (input: SceneBuildInputManifest["inputs"][number]) => {
    const key = fold(input.path);
    let evidence = inputEvidence.get(key);
    if (evidence === undefined) {
      evidence = (async () => {
        const resolved = await resolvePath(fs, input.path, projectId, signal);
        if (!resolved.ok || resolved.path !== input.path) return null;
        const read = await cancellable(signal, () => fs.readProjectBounded(projectId, resolved.path, input.byteLength, signal));
        if (read.cancelled || !read.value.ok || read.value.value.byteLength !== input.byteLength) return null;
        const bytes = read.value.value;
        const hashed = await cancellable(signal, () => sha256Hex(bytes));
        if (hashed.cancelled) return null;
        return { path: resolved.path, byteLength: bytes.byteLength, sha256: hashed.value };
      })();
      inputEvidence.set(key, evidence);
    }
    return evidence;
  };
  const verifyManifest = (manifest: SceneBuildInputManifest, encoded: { readonly bytes: Uint8Array; readonly hash: string }): Promise<Uint8Array | null> => {
    let verified = verifiedManifests.get(encoded.hash);
    if (verified === undefined) {
      verified = (async () => {
        const stored = await cancellable(signal, () => storage.readManifest(encoded.hash));
        if (stored.cancelled || !stored.value.ok || stored.value.value === null) return null;
        const bytes = stored.value.value;
        const storedHash = await cancellable(signal, () => sha256Hex(bytes));
        if (storedHash.cancelled || storedHash.value !== encoded.hash || !sameBytes(bytes, encoded.bytes)) return null;
        for (const input of manifest.inputs) {
          const evidence = await cancellable(signal, () => readInput(input));
          if (evidence.cancelled || evidence.value === null ||
              evidence.value.path !== input.path || evidence.value.byteLength !== input.byteLength ||
              evidence.value.sha256 !== input.sha256) return null;
        }
        return bytes;
      })();
      verifiedManifests.set(encoded.hash, verified);
    }
    return verified;
  };

  for (const output of snapshots) {
    if (signal.aborted) return cancelled();
    if (!validPath(output.path)) return { ok: false, message: `Invalid freshness target: ${output.path}` };
    const resolved = await cancellable(signal, () => resolvePath(fs, output.path, projectId, signal));
    if (resolved.cancelled) return cancelled();
    if (!resolved.value.ok) return resolved.value;
    const resolvedPath = resolved.value.path;
    const file = await cancellable(signal, () => fs.read(resolvedPath));
    if (file.cancelled) return cancelled();
    if (!file.value.ok) return { ok: false, message: `Build output is missing or unreadable: ${output.path}` };
    const outputBytes = file.value.value;
    const outputHash = await cancellable(signal, () => sha256Hex(outputBytes));
    if (outputHash.cancelled) return cancelled();
    const recordBytes = await cancellable(signal, () => storage.readRecord(resolvedPath));
    if (recordBytes.cancelled) return cancelled();
    if (!recordBytes.value.ok || recordBytes.value.value === null) return { ok: false, message: `Build output receipt is missing or unreadable: ${output.path}` };
    const receiptBytes = recordBytes.value.value;
    const record = parseRecord(receiptBytes);
    if (record === null || fold(record.producer) !== fold(output.producer) ||
        fold(record.output) !== fold(resolvedPath) || record.sha256 !== outputHash.value) {
      return { ok: false, message: `Build output receipt is stale: ${output.path}` };
    }
    const recordPathHash = await cancellable(signal, () => foldedHash(resolvedPath));
    if (recordPathHash.cancelled) return cancelled();
    const receiptHash = await cancellable(signal, () => sha256Hex(receiptBytes));
    if (receiptHash.cancelled) return cancelled();
    const recordPath = `.tkr-history/scene-build/${recordPathHash.value}.json`;
    if (!addExpectedFile({ path: recordPath, sha256: receiptHash.value, readLimit: receiptBytes.byteLength })) {
      return { ok: false, message: `Conflicting ownership evidence for ${output.path}.` };
    }
    const pendingPath = `.tkr-history/scene-build/${recordPathHash.value}.pending`;
    if (!addExpectedFile({ path: pendingPath, sha256: null, readLimit: null })) {
      return { ok: false, message: `Conflicting pending-marker evidence for ${output.path}.` };
    }
    const pendingPresence = await cancellable(signal, () =>
      resolveProjectPresence(fs, projectId, pendingPath, signal));
    if (pendingPresence.cancelled) return cancelled();
    if (!pendingPresence.value.ok) return pendingPresence.value;
    if (pendingPresence.value.present) return { ok: false, message: `Build output has a pending write: ${output.path}` };
    const pending = await cancellable(signal, () => storage.isPending(resolvedPath));
    if (pending.cancelled) return cancelled();
    if (!pending.value.ok || pending.value.value) return { ok: false, message: `Build output has a pending write: ${output.path}` };

    if (output.provenance === null) {
      if (record.version !== 2 && (record.version !== 3 || record.provenanceHash !== null)) {
        return { ok: false, message: `Ordinary build output receipt is not current: ${output.path}` };
      }
      continue;
    }
    if (record.version !== 3) return { ok: false, message: `Managed output receipt is stale: ${output.path}` };
    const manifest = output.provenance;
    let encodedPromise = encodedManifests.get(manifest);
    if (encodedPromise === undefined) {
      encodedPromise = manifestBytesAndHash(manifest);
      encodedManifests.set(manifest, encodedPromise);
    }
    const encodedResult = await cancellable(signal, () => encodedPromise!);
    if (encodedResult.cancelled) return cancelled();
    const encoded = encodedResult.value;
    if (record.provenanceHash !== encoded.hash) return { ok: false, message: `Managed output receipt is stale: ${output.path}` };
    const manifestBytes = await cancellable(signal, () => verifyManifest(manifest, encoded));
    if (manifestBytes.cancelled) return cancelled();
    if (manifestBytes.value === null) return { ok: false, message: `Managed input manifest or inputs are missing, mismatched, or unreadable: ${output.path}` };
    const manifestPath = `.tkr-history/scene-build/inputs/${encoded.hash}.json`;
    if (!addExpectedFile({ path: manifestPath, sha256: encoded.hash, readLimit: manifestBytes.value.byteLength })) {
      return { ok: false, message: `Conflicting managed manifest evidence for ${output.path}.` };
    }
  }
  return { ok: true, expectedFiles: [...expectedFiles.values()] };
}


/**
 * Call check before showing conflicts; write repeats that review under project-wide serialization. A different producer
 * cannot take over an owned destination. Existing bytes are retained in history before replacement, and an optional
 * input verifier runs after that capture and before the first output write. External filesystem writers are not
 * serialized, so the host filesystem's check/write race cannot be eliminated here.
 */
export function createSceneBuildOwnership(options: {
  readonly fs: Pick<FileSystemService, "read" | "write"> & Partial<Pick<FileSystemService, "list">>;
  readonly storage: SceneBuildOwnershipStorage;
  readonly history: Pick<DocumentHistoryStore, "keep">;
  readonly projectId?: string;
}) {
  async function ownershipPending(output: string): Promise<PlatformResult<boolean>> {
    const exact = await options.storage.isPending(output);
    if (!exact.ok || exact.value || options.storage.location.kind !== "project-folder") return exact;
    if (options.fs.list === undefined) {
      return platformError("io-error", "Cannot verify project pending-marker absence without project listing.");
    }
    const hash = await foldedHash(output);
    const markerPath = `.tkr-history/scene-build/${hash}.pending`;
    const presence = await resolveProjectPresence(
      { listProject: async (_projectId, path) => options.fs.list!(path) },
      "project",
      markerPath,
      null,
    );
    return presence.ok
      ? { ok: true, value: presence.present }
      : platformError("io-error", presence.message);
  }
  async function hasAliasedPending(output: string): Promise<PlatformResult<boolean>> {
    if (options.storage.location.kind !== "project-folder") return { ok: true, value: false };
    if (options.fs.list === undefined) {
      return platformError("io-error", "Cannot verify project pending-marker spelling without project listing.");
    }
    const hash = await foldedHash(output);
    const markerPath = `.tkr-history/scene-build/${hash}.pending`;
    const presence = await resolveProjectPresence(
      { listProject: async (_projectId, path) => options.fs.list!(path) },
      "project",
      markerPath,
      null,
    );
    if (!presence.ok) return platformError("io-error", presence.message);
    return {
      ok: true,
      value: presence.present && (presence.path !== markerPath || presence.kind !== "file"),
    };
  }
  async function pendingMarkerState(output: string): Promise<PlatformResult<{
    readonly pending: boolean;
    readonly exact: boolean;
  }>> {
    const stored = await options.storage.isPending(output);
    if (!stored.ok) return stored;
    if (options.storage.location.kind !== "project-folder") {
      return { ok: true, value: { pending: stored.value, exact: true } };
    }
    if (options.fs.list === undefined) {
      return platformError("io-error", "Cannot verify project pending-marker spelling without project listing.");
    }
    const hash = await foldedHash(output);
    const markerPath = `.tkr-history/scene-build/${hash}.pending`;
    const presence = await resolveProjectPresence(
      { listProject: async (_projectId, path) => options.fs.list!(path) },
      "project",
      markerPath,
      null,
    );
    if (!presence.ok) return platformError("io-error", presence.message);
    const exact = presence.present
      ? presence.path === markerPath && presence.kind === "file"
      : stored.value;
    return {
      ok: true,
      value: { pending: stored.value || presence.present, exact },
    };
  }

  async function check(scene: string, borrowedOutputs: readonly SceneBuildOutput[]): Promise<SceneBuildCheckResult> {
    if (!validPath(scene)) return { ok: false, message: "The scene path must be project-relative." };
    const provenanceCache = new WeakMap<object, Map<string, SceneBuildInputManifest | null>>();
    const outputs: SnapshotSceneBuildOutput[] = [];
    for (const output of borrowedOutputs) {
      const producer = output.producer ?? scene;
      const provenance = snapshotProvenance(output.provenance, producer, provenanceCache);
      if (output.provenance != null && provenance === null) return { ok: false, message: `Invalid managed provenance for ${output.path}.` };
      outputs.push({ ...output, bytes: output.bytes.slice(), provenance });
    }
    const paths = new Set<string>();
    const observations: SceneBuildObservation[] = [];
    const conflicts: SceneBuildConflict[] = [];
    const manifestCache = new WeakMap<object, { readonly bytes: Uint8Array; readonly hash: string }>();
    const checkedManifests = new Map<string, boolean>();
    for (const output of outputs) {
      if (!validPath(output.path) || paths.has(fold(output.path))) return { ok: false, message: `Invalid or duplicate output path: ${output.path}` };
      const producer = output.producer ?? scene;
      if (!validPath(producer)) return { ok: false, message: `Invalid producer path: ${producer}` };
      let provenanceHash: string | null = null;
      let expectedManifest: Uint8Array | null = null;
      if (output.provenance != null) {
        const manifest = output.provenance;
        let encoded = manifestCache.get(manifest);
        if (encoded === undefined) {
          encoded = await manifestBytesAndHash(manifest);
          manifestCache.set(manifest, encoded);
        }
        provenanceHash = encoded.hash;
        expectedManifest = encoded.bytes;
      }
      const inspected = await inspectSceneBuildOutput({
        fs: options.fs, storage: options.storage, output: output.path,
      });
      if (!inspected.ok) return inspected;
      const { path: resolvedPath, record, recordBytes: raw, pending } = inspected.inspection;
      paths.add(fold(output.path));
      const file = await options.fs.read(resolvedPath);
      if (!file.ok && file.error.code !== "not-found") return { ok: false, message: `Cannot read ${output.path}: ${file.error.message}` };
      const currentHash = file.ok ? await sha256Hex(file.value) : null;
      const recordHash = raw === null ? null : await sha256Hex(raw);
      const plannedHash = await sha256Hex(output.bytes);
      let storedManifestMatches = output.provenance === null;
      if (expectedManifest !== null && provenanceHash !== null && record?.version === 3 && record.provenanceHash === provenanceHash) {
        let matches = checkedManifests.get(provenanceHash);
        if (matches === undefined) {
          const stored = await options.storage.readManifest(provenanceHash);
          if (!stored.ok) return { ok: false, message: `Cannot read managed input manifest for ${output.path}: ${stored.error.message}` };
          matches = stored.value !== null;
          if (stored.value !== null && (await sha256Hex(stored.value) !== provenanceHash || !sameBytes(stored.value, expectedManifest))) {
            return { ok: false, message: `Managed input manifest is corrupted or mismatched: ${output.path}` };
          }
          checkedManifests.set(provenanceHash, matches);
        }
        storedManifestMatches = matches;
      }
      let kind: SceneBuildConflictKind | null = null;
      const sameOutput = record !== null && fold(record.output) === fold(resolvedPath);
      const sceneMatches = record !== null && fold(record.scene) === fold(scene);
      const producerMatches = record !== null && fold(record.producer) === fold(producer);
      const receiptMatches = output.provenance == null
        ? record !== null && (record.version === 2 || record.provenanceHash === null)
        : record?.version === 3 && record.provenanceHash === provenanceHash && storedManifestMatches;
      const identicalVerified = !pending && record !== null && sameOutput && producerMatches && currentHash !== null &&
        currentHash === record.sha256 && currentHash === plannedHash && receiptMatches;
      if (record !== null && (!sameOutput || !producerMatches)) kind = "owner-mismatch";
      else if (pending || (raw !== null && record === null)) kind = "untrusted";
      else if (record === null && currentHash !== null) kind = "unowned";
      else if (record !== null && currentHash === null) kind = "missing";
      else if (record !== null && currentHash !== record.sha256) kind = "modified";
      else if (record !== null && !receiptMatches) kind = "stale";
      const skipReason = identicalVerified ? (sceneMatches ? "unchanged" : "shared") : null;
      observations.push({ path: output.path, resolvedPath, producer, plannedHash, currentHash, recordHash, record, pending, skipReason, provenanceHash });
      if (kind !== null) {
        const message = kind === "stale"
          ? `${output.path}: stale build evidence; review before regenerating.`
          : `${output.path}: ${kind} build output; review before replacing or recreating it.`;
        conflicts.push({ path: output.path, kind, message });
      }
    }
    return { ok: true, check: { scene, observations, conflicts } };
  }

  async function write(
    review: SceneBuildCheck,
    outputs: readonly SceneBuildOutput[],
    authorizedPaths: readonly string[] = [],
    verifyInputs?: () => Promise<Verification>,
    checkPublication: (() => Verification) | null = null,
  ): Promise<SceneBuildWriteResult> {
    const provenanceCache = new WeakMap<object, Map<string, SceneBuildInputManifest | null>>();
    const safeOutputs: SnapshotSceneBuildOutput[] = [];
    for (const output of outputs) {
      const provenance = snapshotProvenance(output.provenance, output.producer ?? review.scene, provenanceCache);
      if (output.provenance != null && provenance === null) {
        return { ok: false, message: `Invalid managed provenance for ${output.path}.`, outcomes: [] };
      }
      safeOutputs.push({ ...output, bytes: output.bytes.slice(), provenance });
    }
    const safeAuthorizedPaths = authorizedPaths.slice();
    return withSceneBuildProjectWrite(options.projectId ?? options.fs, () =>
      commit(review, safeOutputs, safeAuthorizedPaths, verifyInputs, checkPublication));
  }

  async function commit(
    review: SceneBuildCheck,
    safeOutputs: readonly SnapshotSceneBuildOutput[],
    safeAuthorizedPaths: readonly string[],
    verifyInputs?: () => Promise<Verification>,
    checkPublication: (() => Verification) | null = null,
  ): Promise<SceneBuildWriteResult> {
    const empty: SceneBuildWriteOutcome[] = [];
    const fresh = await check(review.scene, safeOutputs);
    if (!fresh.ok) return { ok: false, message: fresh.message, outcomes: empty };
    if (JSON.stringify(fresh.check) !== JSON.stringify(review)) return { ok: false, message: "Outputs or ownership changed since review; check and review again.", outcomes: empty };
    if (fresh.check.conflicts.some((conflict) => conflict.kind === "owner-mismatch")) return { ok: false, message: "A different producer already owns an output.", outcomes: empty };
    const authorized = new Set(safeAuthorizedPaths.map(fold));
    if (fresh.check.conflicts.some((conflict) => !authorized.has(fold(conflict.path)))) return { ok: false, message: "Every conflict requires explicit authorization before writing.", outcomes: empty };

    // Retain only bytes that will actually be replaced; unchanged verified outputs need no new history entry.
    for (const observation of fresh.check.observations) {
      if (observation.skipReason !== null || observation.currentHash === null || observation.currentHash === observation.plannedHash) continue;
      const file = await options.fs.read(observation.resolvedPath);
      if (!file.ok || await sha256Hex(file.value) !== observation.currentHash) return { ok: false, message: `${observation.path} changed while preparing history; review again.`, outcomes: empty };
      try {
        const kept = await options.history.keep(observation.resolvedPath, file.value, "before-conflict-resolution");
        if (kept.outcome === "uncovered") return { ok: false, message: `History cannot retain ${observation.path} (${kept.reason}).`, outcomes: empty };
      } catch (error) { return { ok: false, message: `Could not retain ${observation.path} in history: ${String(error)}`, outcomes: empty }; }
    }

    // Verify last: history capture waits on the host, so inputs are observed immediately before any output write.
    if (verifyInputs !== undefined) {
      try {
        const verified = await verifyInputs();
        if (!verified.ok) return { ok: false, message: verified.message, outcomes: empty };
      } catch (error) { return { ok: false, message: `Could not verify build inputs: ${String(error)}`, outcomes: empty }; }
    }

    const outcomes: SceneBuildWriteOutcome[] = [];
    const stop = (index: number, status: SceneBuildWriteOutcome["status"], message: string): void => {
      outcomes.push({ path: safeOutputs[index]!.path, status, message });
      for (let later = index + 1; later < safeOutputs.length; later += 1) {
        outcomes.push({ path: safeOutputs[later]!.path, status: "not-written", message: "Not written because an earlier output failed." });
      }
    };
    const publicationCheck = (): Verification => {
      if (checkPublication === null) return { ok: true };
      try { return checkPublication(); }
      catch (error) { return { ok: false, message: `Could not verify scene publication state: ${String(error)}` }; }
    };
    const manifestCache = new WeakMap<object, { readonly bytes: Uint8Array; readonly hash: string }>();
    const verifyReviewedReceipt = async (
      observation: SceneBuildObservation,
      path: string,
    ): Promise<Verification> => {
      const receipt = await options.storage.readRecord(observation.resolvedPath);
      if (!receipt.ok) {
        return { ok: false, message: `Could not recheck ownership receipt for ${path}: ${receipt.error.message}.` };
      }
      const receiptHash = receipt.value === null ? null : await sha256Hex(receipt.value);
      return receiptHash === observation.recordHash
        ? { ok: true }
        : { ok: false, message: `Ownership evidence changed after input verification for ${path}.` };
    };
    const recheckOutput = async (
      output: SnapshotSceneBuildOutput,
      observation: SceneBuildObservation,
      expectedHash: string | null,
    ): Promise<{ readonly ok: true; readonly path: string } | { readonly ok: false; readonly message: string }> => {
      const latestPath = await resolvePath(options.fs, output.path);
      if (!latestPath.ok || latestPath.path !== observation.resolvedPath) {
        return { ok: false, message: latestPath.ok ? "Output path changed after review; it was left untouched." : latestPath.message };
      }
      const latest = await options.fs.read(latestPath.path);
      if (!latest.ok && latest.error.code !== "not-found") {
        return { ok: false, message: `Could not recheck output immediately before publication: ${latest.error.message}` };
      }
      const latestHash = latest.ok ? await sha256Hex(latest.value) : null;
      if (latestHash !== expectedHash) return { ok: false, message: "Output changed after review; it was left untouched." };
      return { ok: true, path: latestPath.path };
    };
    const verifyReusedEvidence = async (index: number): Promise<string | null> => {
      const output = safeOutputs[index]!;
      const observation = fresh.check.observations[index]!;
      const receiptCheck = await verifyReviewedReceipt(observation, output.path);
      if (!receiptCheck.ok) return receiptCheck.message;
      if (output.provenance !== null) {
        let manifest = manifestCache.get(output.provenance);
        if (manifest === undefined) {
          manifest = await manifestBytesAndHash(output.provenance);
          manifestCache.set(output.provenance, manifest);
        }
        const stored = await options.storage.readManifest(manifest.hash);
        if (!stored.ok || stored.value === null || !sameBytes(stored.value, manifest.bytes)) {
          return `Managed input manifest changed after input verification for ${output.path}.`;
        }
      }
      const pending = await ownershipPending(observation.resolvedPath);
      return !pending.ok || pending.value ? `Ownership evidence changed after input verification for ${output.path}.` : null;
    };
    for (let index = 0; index < safeOutputs.length; index += 1) {
      if (fresh.check.observations[index]!.skipReason === null) continue;
      const message = await verifyReusedEvidence(index);
      if (message !== null) {
        return {
          ok: false,
          message,
          outcomes: safeOutputs.map(({ path }) => ({ path, status: "not-written" as const, message })),
        };
      }
    }

    const publishedManifests = new Set<string>();
    for (let index = 0; index < safeOutputs.length; index += 1) {
      const output = safeOutputs[index]!;
      const observation = fresh.check.observations[index]!;
      const live = publicationCheck();
      if (!live.ok) {
        stop(index, "not-written", live.message);
        break;
      }
      const resolved = await resolvePath(options.fs, output.path);
      if (!resolved.ok || resolved.path !== observation.resolvedPath) {
        stop(index, "not-written", resolved.ok ? "Output path changed after review; it was left untouched." : resolved.message);
        break;
      }
      if (observation.skipReason !== null) {
        const file = await options.fs.read(resolved.path);
        if (!file.ok || await sha256Hex(file.value) !== observation.currentHash) {
          stop(index, "not-written", "Output changed after review; it was left untouched.");
          break;
        }
        const evidenceFailure = await verifyReusedEvidence(index);
        if (evidenceFailure !== null) {
          stop(index, "not-written", evidenceFailure);
          break;
        }
        const verified = publicationCheck();
        if (!verified.ok) {
          stop(index, "not-written", verified.message);
          break;
        }
        outcomes.push({
          path: output.path,
          status: observation.skipReason,
          message: observation.skipReason === "shared" ? "Identical output and provenance from the same producer was reused without rewriting." : "Output already matches its trusted build; no write was needed.",
        });
        continue;
      }
      const initialPublication = publicationCheck();
      if (!initialPublication.ok) {
        stop(index, "not-written", initialPublication.message);
        break;
      }
      const existingPending = await ownershipPending(resolved.path);
      if (!existingPending.ok || (existingPending.value &&
          !(observation.pending && authorized.has(fold(output.path))))) {
        stop(index, "not-written", existingPending.ok
          ? "Output acquired a pending write after review."
          : existingPending.error.message);
        break;
      }
      if (existingPending.value) {
        const aliasedPending = await hasAliasedPending(resolved.path);
        if (!aliasedPending.ok || aliasedPending.value) {
          stop(index, "not-written", aliasedPending.ok
            ? "A case-aliased pending marker cannot be safely recovered; remove it and review again."
            : aliasedPending.error.message);
          break;
        }
      }
      const receiptBeforeMarker = await verifyReviewedReceipt(observation, output.path);
      if (!receiptBeforeMarker.ok) {
        stop(index, "not-written", receiptBeforeMarker.message);
        break;
      }
      const pendingAfterReceipt = await pendingMarkerState(resolved.path);
      if (!pendingAfterReceipt.ok) {
        stop(index, "not-written", pendingAfterReceipt.error.message);
        break;
      }
      if (pendingAfterReceipt.value.pending && !pendingAfterReceipt.value.exact) {
        stop(index, "not-written", "A case-aliased pending marker cannot be safely recovered; remove it and review again.");
        break;
      }
      if (pendingAfterReceipt.value.pending &&
          !(observation.pending && authorized.has(fold(output.path)))) {
        stop(index, "not-written", "Output acquired a pending write after review.");
        break;
      }
      const pending = await options.storage.markPending(resolved.path, publicationCheck);
      if (!pending.ok) {
        stop(index, "not-written", `Could not mark ownership pending: ${pending.error.message}`);
        break;
      }
      const current = await options.fs.read(resolved.path);
      if (!current.ok && current.error.code !== "not-found") {
        stop(index, "not-written", `Could not recheck output immediately before writing: ${current.error.message}`);
        break;
      }
      const currentHash = current.ok ? await sha256Hex(current.value) : null;
      if (currentHash !== observation.currentHash) {
        stop(index, "not-written", "Output changed after review; it was left untouched.");
        break;
      }
      const receiptBeforeManifest = await verifyReviewedReceipt(observation, output.path);
      if (!receiptBeforeManifest.ok) {
        stop(index, "not-written", receiptBeforeManifest.message);
        break;
      }
      let manifestHash: string | null = null;
      if (output.provenance !== null) {
        const manifest = output.provenance;
        let encoded = manifestCache.get(manifest);
        if (encoded === undefined) {
          encoded = await manifestBytesAndHash(manifest);
          manifestCache.set(manifest, encoded);
        }
        manifestHash = encoded.hash;
        if (!publishedManifests.has(manifestHash)) {
          const stored = await options.storage.readManifest(manifestHash);
          if (!stored.ok) {
            stop(index, "record-failed", `Could not read managed input manifest: ${stored.error.message}`);
            break;
          }
          if (stored.value !== null && (await sha256Hex(stored.value) !== manifestHash || !sameBytes(stored.value, encoded.bytes))) {
            stop(index, "record-failed", "A content-addressed managed input manifest exists with contradictory bytes.");
            break;
          }
          if (stored.value === null) {
            const verified = publicationCheck();
            if (!verified.ok) {
              stop(index, "not-written", verified.message);
              break;
            }
            const receiptBeforeManifestWrite = await verifyReviewedReceipt(observation, output.path);
            if (!receiptBeforeManifestWrite.ok) {
              stop(index, "not-written", receiptBeforeManifestWrite.message);
              break;
            }
            const savedManifest = await options.storage.writeManifest(manifestHash, encoded.bytes, publicationCheck);
            if (!savedManifest.ok) {
              stop(index, "record-failed", `Could not publish managed input manifest: ${savedManifest.error.message}`);
              break;
            }
          }
          publishedManifests.add(manifestHash);
        }
      }
      const rewriteOutput = currentHash !== observation.plannedHash;
      const latestPath = await resolvePath(options.fs, output.path);
      if (!latestPath.ok || latestPath.path !== observation.resolvedPath) {
        stop(index, "not-written", latestPath.ok ? "Output path changed after review; it was left untouched." : latestPath.message);
        break;
      }
      const latest = await options.fs.read(latestPath.path);
      if (!latest.ok && latest.error.code !== "not-found") {
        stop(index, "not-written", `Could not recheck output immediately before publication: ${latest.error.message}`);
        break;
      }
      const latestHash = latest.ok ? await sha256Hex(latest.value) : null;
      if (latestHash !== observation.currentHash) {
        stop(index, "not-written", "Output changed after review; it was left untouched.");
        break;
      }
      if (rewriteOutput) {
        const verified = publicationCheck();
        if (!verified.ok) {
          stop(index, "not-written", verified.message);
          break;
        }
        const receiptCheck = await verifyReviewedReceipt(observation, output.path);
        if (!receiptCheck.ok) {
          stop(index, "not-written", receiptCheck.message);
          break;
        }
        const outputCheck = await recheckOutput(output, observation, observation.currentHash);
        if (!outputCheck.ok) {
          stop(index, "not-written", outputCheck.message);
          break;
        }
        const finalPublication = publicationCheck();
        if (!finalPublication.ok) {
          stop(index, "not-written", finalPublication.message);
          break;
        }
        const result = await options.fs.write(outputCheck.path, output.bytes);
        if (!result.ok) {
          stop(index, "file-failed", result.error.message);
          break;
        }
      }
      const verified = publicationCheck();
      if (!verified.ok) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, but ownership remains pending: ${verified.message}`);
        break;
      }
      const receiptCheck = await verifyReviewedReceipt(observation, output.path);
      if (!receiptCheck.ok) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, but ownership remains pending: ${receiptCheck.message}`);
        break;
      }
      const outputCheck = await recheckOutput(output, observation, observation.plannedHash);
      if (!outputCheck.ok) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, but ownership remains pending: ${outputCheck.message}`);
        break;
      }
      const finalPublication = publicationCheck();
      if (!finalPublication.ok) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, but ownership remains pending: ${finalPublication.message}`);
        break;
      }
      const record: SceneBuildRecord = {
        version: 3,
        scene: review.scene,
        producer: observation.producer,
        output: outputCheck.path,
        sha256: observation.plannedHash,
        provenanceHash: manifestHash,
      };
      const saved = await options.storage.writeRecord(outputCheck.path, utf8Encode(`${JSON.stringify(record)}\n`), publicationCheck);
      if (!saved.ok) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, but ownership could not be recorded: ${saved.error.message}`);
        break;
      }
      const clearVerified = publicationCheck();
      if (!clearVerified.ok) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, ownership was recorded but remains pending: ${clearVerified.message}`);
        break;
      }
      const cleared = await options.storage.clearPending(latestPath.path, publicationCheck);
      if (!cleared.ok) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, but ownership remains untrusted: ${cleared.error.message}`);
        break;
      }
      const remainingPending = await ownershipPending(latestPath.path);
      if (!remainingPending.ok || remainingPending.value) {
        stop(index, "record-failed", `Output ${rewriteOutput ? "written" : "unchanged"}, but a pending marker remains${remainingPending.ok ? "." : `: ${remainingPending.error.message}`}`);
        break;
      }
      outcomes.push({
        path: output.path,
        status: rewriteOutput ? "written" : "unchanged",
        message: rewriteOutput ? "Output and ownership recorded." : "Output bytes were unchanged; managed provenance was refreshed.",
      });
    }
    return outcomes.every((outcome) => outcome.status === "written" || outcome.status === "unchanged" || outcome.status === "shared")
      ? { ok: true, outcomes }
      : { ok: false, message: "Some outputs were not fully recorded; see individual outcomes.", outcomes };
  }
  return { location: options.storage.location, check, write };
}
