import { artworkSourceCodec, type ArtworkSourceSnapshot, type CheckpointTarget } from "@tk-reawakened/editor-model";

interface ArtworkReference { readonly path: string; readonly followsSource: boolean }
interface ArtworkSourceCheckpointPort {
  statProject(path: string): Promise<ArtworkFileKind | null>;
  readProject(path: string): Promise<Uint8Array | null>;
  createNamedCheckpoint(name: string, targets: readonly CheckpointTarget[]): Promise<void>;
}

type ArtworkFileKind = "file" | "directory" | "link";
type ArtworkPathStat = (path: string) => Promise<ArtworkFileKind | null>;

export async function assertArtworkPathHasNoLinks(path: string, statProject: ArtworkPathStat): Promise<void> {
  const canonical = canonicalProjectPath(path);
  let prefix = "";
  for (const segment of canonical.split("/")) {
    prefix = prefix === "" ? segment : `${prefix}/${segment}`;
    const kind = await statProject(prefix);
    if (kind === "link") throw new Error(`Artwork dependency path traverses a symbolic link: ${prefix}.`);
    if (kind === null) return;
  }
}

function referencesOf(artwork: ArtworkSourceSnapshot["artwork"]): ArtworkReference[] {
  const references: ArtworkReference[] = [];
  for (const frame of artwork.frames) {
    for (const cel of frame.cels) references.push({ path: cel.png, followsSource: false });
    for (const override of frame.overrides) if ("png" in override) references.push({ path: override.png, followsSource: false });
    for (const input of frame.recipe?.inputs ?? []) {
      const sample = input.sample;
      if ("source" in sample) references.push({ path: sample.source, followsSource: true });
      else references.push({ path: sample.file, followsSource: false });
    }
  }
  return references;
}
function canonicalProjectPath(path: string): string {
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
  const normalized = segments.join("/");
  return normalized;
}

/** Capture one saved source revision and every referenced image or managed source in the existing checkpoint-group store. */
export async function createArtworkSourceRevisionCheckpoint(
  sourcePath: string,
  sourceBytes: Uint8Array,
  name: string,
  port: ArtworkSourceCheckpointPort,
): Promise<void> {
  const sourceIdentity = canonicalProjectPath(sourcePath);
  const pending: { readonly path: string; readonly identity: string; readonly bytes: Uint8Array | null; readonly followsSource: boolean }[] = [
    { path: sourceIdentity, identity: sourceIdentity.replace(/[A-Z]/g, (character) => character.toLowerCase()), bytes: sourceBytes, followsSource: true },
  ];
  const scheduled = new Set<string>([pending[0]!.identity]);
  const targets: CheckpointTarget[] = [];
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index]!;
    targets.push({ path: current.path, bytes: null, expectedBefore: current.bytes });
    if (!current.followsSource || current.bytes === null) continue;
    const parsed = artworkSourceCodec.read(current.bytes, current.path);
    if (!parsed.ok) throw new Error(`Cannot checkpoint the complete artwork source revision: ${current.path} is not a valid source (${parsed.error.message}).`);
    for (const reference of referencesOf(parsed.value.artwork)) {
      const path = canonicalProjectPath(reference.path);
      const identity = path.replace(/[A-Z]/g, (character) => character.toLowerCase());
      if (scheduled.has(identity)) continue;
      scheduled.add(identity);
      await assertArtworkPathHasNoLinks(path, port.statProject);
      pending.push({ path, identity, bytes: await port.readProject(path), followsSource: reference.followsSource });
    }
  }
  await port.createNamedCheckpoint(name, targets);
}
