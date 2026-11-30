import { artworkSourceCodec, type ArtworkSourceSnapshot, type CheckpointTarget } from "@tk-reawakened/editor-model";

interface ArtworkReference { readonly path: string; readonly followsSource: boolean }
interface ArtworkSourceCheckpointPort {
  readProject(path: string): Promise<Uint8Array | null>;
  createNamedCheckpoint(name: string, targets: readonly CheckpointTarget[]): Promise<void>;
}

function referencesOf(artwork: ArtworkSourceSnapshot["artwork"]): ArtworkReference[] {
  const references: ArtworkReference[] = [];
  for (const frame of artwork.frames) {
    for (const cel of frame.cels) references.push({ path: cel.png, followsSource: false });
    for (const patch of frame.overrides) references.push({ path: patch.png, followsSource: false });
    for (const input of frame.recipe?.inputs ?? []) {
      const sample = input.sample;
      if ("source" in sample) references.push({ path: sample.source, followsSource: true });
      else references.push({ path: sample.file, followsSource: false });
    }
  }
  return references;
}

/** Capture one saved source revision and every referenced image or managed source in the existing checkpoint-group store. */
export async function createArtworkSourceRevisionCheckpoint(
  sourcePath: string,
  sourceBytes: Uint8Array,
  name: string,
  port: ArtworkSourceCheckpointPort,
): Promise<void> {
  const pending: { readonly path: string; readonly bytes: Uint8Array | null; readonly followsSource: boolean }[] = [
    { path: sourcePath, bytes: sourceBytes, followsSource: true },
  ];
  const scheduled = new Set<string>([sourcePath]);
  const targets: CheckpointTarget[] = [];
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index]!;
    targets.push({ path: current.path, bytes: null, expectedBefore: current.bytes });
    if (!current.followsSource || current.bytes === null) continue;
    const parsed = artworkSourceCodec.read(current.bytes, current.path);
    if (!parsed.ok) throw new Error(`Cannot checkpoint the complete artwork source revision: ${current.path} is not a valid source (${parsed.error.message}).`);
    for (const reference of referencesOf(parsed.value.artwork)) {
      if (scheduled.has(reference.path)) continue;
      scheduled.add(reference.path);
      pending.push({ path: reference.path, bytes: await port.readProject(reference.path), followsSource: reference.followsSource });
    }
  }
  await port.createNamedCheckpoint(name, targets);
}
