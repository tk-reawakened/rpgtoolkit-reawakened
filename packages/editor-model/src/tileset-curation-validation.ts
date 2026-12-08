import { utf8Decode } from "@tk-reawakened/core";
import { readTileset } from "@tk-reawakened/native-data";
import { prepareNativeRegionBrush } from "./native-region-brush.ts";
import { createCurationArtwork } from "./tileset-curation-artwork.ts";
import { planNativeTilesetCuration } from "./tileset-curation-native.ts";
import { curationOverlayFs, curationPathKey, type CurationProjectInputs } from "./tileset-curation-project.ts";

export function proposedCurationInputs(inputs: CurationProjectInputs, projectId: string, targets: Iterable<{ readonly path: string; readonly bytes: Uint8Array | null }>): CurationProjectInputs {
  const files = new Map(inputs.files);
  const changes = new Map<string, { path: string; bytes: Uint8Array | null }>();
  for (const target of targets) {
    const key = curationPathKey(target.path);
    changes.set(key, target);
    if (target.bytes === null) files.delete(key);
    else files.set(key, { path: target.path, bytes: target.bytes, savedBytes: inputs.files.get(key)?.savedBytes ?? null, origin: "unsaved", readProblem: null });
  }
  return { ...inputs, files, paths: [...files.values()].map((file) => file.path).sort(), fs: curationOverlayFs(inputs.fs, projectId, changes, inputs.signal) };
}

/** Recovery and historical replacement must meet the same actual encoder/brush contract as new curation. */
export async function validateCurationNativeProposal(options: {
  readonly current: CurationProjectInputs;
  readonly projectId: string;
  readonly projectFolder: string;
  readonly targets: readonly { readonly path: string; readonly bytes: Uint8Array | null }[];
  readonly validateGeneratedOutput: (path: string, producer: string, inputs: CurationProjectInputs, proposedPaths: ReadonlySet<string>) => Promise<string | null>;
}): Promise<{ readonly problems: readonly { readonly path: string; readonly message: string }[]; readonly footprintChanged: boolean; readonly generatedOutputs: readonly { readonly path: string; readonly producer: string }[] }> {
  const { current, projectId, projectFolder, targets } = options;
  const proposed = proposedCurationInputs(current, projectId, targets);
  const proposedPaths = new Set(targets.map((target) => curationPathKey(target.path)));
  const palette = [...proposed.files.values()].find((file) => /\.tkrtst$/i.test(file.path));
  if (palette === undefined || palette.bytes === null) return { problems: [{ path: "(native ownership)", message: "The proposed graph has no readable native palette." }], footprintChanged: false, generatedOutputs: [] };
  const parsed = readTileset(utf8Decode(palette.bytes));
  if (!parsed.ok) return { problems: parsed.problems.map((problem) => ({ path: palette.path, message: problem.message })), footprintChanged: false, generatedOutputs: [] };
  const artwork = createCurationArtwork(proposed, projectId);
  let generatedOutputs: readonly { readonly path: string; readonly producer: string }[] = [];
  try {
    const planned = await planNativeTilesetCuration({
      inventory: proposed, projectId, projectFolder, signal: current.signal,
      operation: { kind: "reorder", tilesetPath: palette.path, members: parsed.tileset.tiles.map((member) => member.tile) },
      ports: {
        resolveCrop: artwork.resolveCrop,
        validateGeneratedOutput: (path, producer) => options.validateGeneratedOutput(path, producer, proposed, proposedPaths),
      },
    });
    if (!planned.ok) return { problems: planned.problems, footprintChanged: false, generatedOutputs: [] };
    generatedOutputs = planned.outputsAfter.flatMap((entry) => entry.outputs.map((output) => ({ path: output.path, producer: entry.tilesetPath })));
  } finally { artwork.release(); }
  const problems: { path: string; message: string }[] = [];
  let footprintChanged = false;
  for (const file of current.files.values()) {
    if (!/\.tkrtst$/i.test(file.path)) continue;
    const before = await prepareNativeRegionBrush({ projectId, projectFolder, tilesetPath: file.path, fs: current.fs, signal: current.signal, checkInputState: null });
    if (!before.ok) continue;
    const after = await prepareNativeRegionBrush({ projectId, projectFolder, tilesetPath: file.path, fs: proposed.fs, signal: current.signal, checkInputState: null });
    if (!after.ok) { problems.push({ path: file.path, message: `The saved region brush would become unusable: ${after.message}` }); continue; }
    footprintChanged ||= before.brush.width !== after.brush.width || before.brush.height !== after.brush.height
      || before.brush.cells.length !== after.brush.cells.length
      || before.brush.cells.some((cell) => !after.brush.cells.some((other) => cell.x === other.x && cell.y === other.y));
  }
  return { problems, footprintChanged, generatedOutputs };
}
