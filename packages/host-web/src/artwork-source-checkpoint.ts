import { decodeTexture } from "@tk-reawakened/core";
import { artworkSourceCodec, sha256Hex, type ArtworkSourceSnapshot, type CheckpointTarget } from "@tk-reawakened/editor-model";

const MAX_ARTWORK_SOURCE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_PAYLOAD_BYTES = 512 * 1024 * 1024;
const MAX_DEPENDENCY_BYTES = 128 * 1024 * 1024;
const PAYLOAD_PATH = /^\.tkr-artwork-pixels\/([a-f0-9]{64})\.png$/;

function foldProjectPath(path: string): string {
  return path.replace(/[A-Z]/g, (character) => String.fromCharCode(character.charCodeAt(0) + 32));
}

interface ArtworkCheckpointPort {
  resolveProjectPath(path: string): Promise<{ readonly path: string; readonly exists: boolean }>;
  statProject(path: string): Promise<{ readonly kind: string; readonly size: number } | null>;
  readProjectBounded(path: string, maxBytes: number): Promise<Uint8Array>;
  createNamedCheckpoint(name: string, targets: readonly CheckpointTarget[]): Promise<{
    readonly ok: true;
    readonly value: { readonly files: readonly { readonly path: string; readonly status: string }[] };
  } | { readonly ok: false; readonly error: { readonly message: string } }>;
}

function referencesOf(artwork: ArtworkSourceSnapshot["artwork"]): { readonly path: string; readonly source: boolean }[] {
  const references: { path: string; source: boolean }[] = [];
  for (const frame of artwork.frames) {
    for (const cel of frame.cels) references.push({ path: cel.png, source: false });
    for (const patch of frame.overrides) references.push({ path: patch.png, source: false });
    for (const input of frame.recipe?.inputs ?? []) {
      const sample = input.sample;
      references.push("source" in sample ? { path: sample.source, source: true } : { path: sample.file, source: false });
    }
  }
  return references;
}

function projectPath(path: string): string {
  if (path.length === 0 || path.startsWith("/") || path.includes("\\") || /^[a-z][a-z0-9+.-]*:/i.test(path) || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new Error(`Unsafe artwork dependency path: ${path}`);
  }
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") throw new Error(`Artwork dependency escapes the project root: ${path}`);
    segments.push(segment);
  }
  if (segments.length === 0) throw new Error(`Empty artwork dependency path: ${path}`);
  return segments.join("/");
}

/** Snapshot a saved artwork revision and every transitive source/payload dependency before the manifest is replaced. */
export async function checkpointArtworkSourceRevision(
  sourcePath: string,
  previousManifest: Uint8Array | null,
  port: ArtworkCheckpointPort,
  intendedPaths: readonly string[] = [],
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  if (previousManifest === null && intendedPaths.length === 0) return { ok: true };
  try {
    const requestedSource = projectPath(sourcePath);
    const resolvedSource = await port.resolveProjectPath(requestedSource);
    if (previousManifest !== null && !resolvedSource.exists) throw new Error(`The saved artwork source ${requestedSource} no longer exists.`);
    const source = resolvedSource.path;
    if (previousManifest !== null && previousManifest.byteLength > MAX_ARTWORK_SOURCE_BYTES) throw new Error(`Artwork source exceeds the ${MAX_ARTWORK_SOURCE_BYTES}-byte checkpoint limit: ${source}.`);
    const pending: { path: string; bytes: Uint8Array | null; followsSource: boolean }[] = previousManifest === null ? [] : [{ path: source, bytes: previousManifest, followsSource: true }];
    const scheduled = new Set([foldProjectPath(source)]);
    const targets: CheckpointTarget[] = [];
    let totalPayloadBytes = 0;
    for (let index = 0; index < pending.length; index++) {
      const current = pending[index]!;
      targets.push({ path: current.path, bytes: null, expectedBefore: current.bytes });
      if (!current.followsSource || current.bytes === null) continue;
      const parsed = artworkSourceCodec.read(current.bytes, current.path);
      if (!parsed.ok) throw new Error(`Cannot checkpoint the complete artwork source revision: ${current.path} is not a valid source (${parsed.error.message}).`);
      for (const reference of referencesOf(parsed.value.artwork)) {
        const authoredPath = projectPath(reference.path);
        const resolved = await port.resolveProjectPath(authoredPath);
        const path = resolved.path;
        const identity = foldProjectPath(path);
        if (scheduled.has(identity)) continue;
        scheduled.add(identity);
        if (!resolved.exists) {
          pending.push({ path, bytes: null, followsSource: reference.source });
          continue;
        }
        const stat = await port.statProject(path);
        if (stat === null) throw new Error(`Artwork dependency disappeared before it could be checkpointed: ${path}.`);
        if (stat.kind !== "file") throw new Error(`Artwork dependency is not a file: ${path}.`);
        const limit = reference.source ? MAX_ARTWORK_SOURCE_BYTES : Math.min(MAX_DEPENDENCY_BYTES, MAX_TOTAL_PAYLOAD_BYTES - totalPayloadBytes);
        if (stat.size > limit) {
          throw new Error(reference.source
            ? `Artwork source exceeds the ${MAX_ARTWORK_SOURCE_BYTES}-byte checkpoint limit: ${path}.`
            : `Artwork payload exceeds the ${limit}-byte saved-revision checkpoint limit: ${path}.`);
        }
        const bytes = await port.readProjectBounded(path, limit);
        if (bytes.byteLength > limit) throw new Error(`Artwork dependency exceeded its bounded read limit: ${path}.`);
        if (!reference.source) totalPayloadBytes += bytes.byteLength;
        pending.push({ path, bytes, followsSource: reference.source });
      }
    }
    for (const intended of intendedPaths) {
      const authoredPath = projectPath(intended);
      const resolved = await port.resolveProjectPath(authoredPath);
      const path = resolved.path;
      const identity = foldProjectPath(path);
      if (scheduled.has(identity)) continue;
      scheduled.add(identity);
      const stat = resolved.exists ? await port.statProject(path) : null;
      if (resolved.exists && (stat === null || stat.kind !== "file")) throw new Error(`Immutable artwork destination is not a file: ${path}.`);
      const before = stat === null ? null : await port.readProjectBounded(path, MAX_DEPENDENCY_BYTES);
      targets.push({ path, bytes: null, expectedBefore: before });
    }
    targets.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
    const name = `Previous saved artwork source revision: ${source}`;
    const captured = await port.createNamedCheckpoint(name, targets);
    if (!captured.ok) return { ok: false, message: captured.error.message };
    const incomplete = captured.value.files.find((file) => file.status !== "written");
    if (incomplete !== undefined) return { ok: false, message: `The checkpoint did not durably capture ${incomplete.path} (${incomplete.status}).` };
    if (captured.value.files.length !== targets.length) return { ok: false, message: "The checkpoint did not capture every artwork source dependency." };
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
