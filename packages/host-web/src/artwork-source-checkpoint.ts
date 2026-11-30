import { artworkSourceCodec, type ArtworkSourceSnapshot, type CheckpointTarget } from "@tk-reawakened/editor-model";

function foldProjectPath(path: string): string {
  return path.replace(/[A-Z]/g, (character) => String.fromCharCode(character.charCodeAt(0) + 32));
}

interface ArtworkCheckpointPort {
  readProject(path: string): Promise<Uint8Array | null>;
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
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  if (previousManifest === null) return { ok: true };
  try {
    const source = projectPath(sourcePath);
    const pending: { path: string; bytes: Uint8Array | null; followsSource: boolean }[] = [{ path: source, bytes: previousManifest, followsSource: true }];
    const scheduled = new Set([foldProjectPath(source)]);
    const targets: CheckpointTarget[] = [];
    for (let index = 0; index < pending.length; index += 1) {
      const current = pending[index]!;
      targets.push({ path: current.path, bytes: null, expectedBefore: current.bytes });
      if (!current.followsSource || current.bytes === null) continue;
      const parsed = artworkSourceCodec.read(current.bytes, current.path);
      if (!parsed.ok) throw new Error(`Cannot checkpoint the complete artwork source revision: ${current.path} is not a valid source (${parsed.error.message}).`);
      for (const reference of referencesOf(parsed.value.artwork)) {
        const path = projectPath(reference.path);
        const identity = foldProjectPath(path);
        if (scheduled.has(identity)) continue;
        scheduled.add(identity);
        const read = await port.readProject(path);
        if (read === null && reference.source) {
          pending.push({ path, bytes: null, followsSource: true });
          continue;
        }
        pending.push({ path, bytes: read, followsSource: reference.source });
      }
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
