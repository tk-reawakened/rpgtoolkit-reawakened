import { documentId, foldId } from "@tk-reawakened/native-data";
import type { FileSystemService, ReadSignal } from "@tk-reawakened/platform-services";
import { prepareManagedArtworkSource, type ArtworkSourceInput, type ManagedArtworkSample, type PreparedManagedArtworkSourceResult } from "./artwork-source-preview.ts";
import type { SceneTileCrop } from "./scene-tile-slots.ts";
import type { SceneInputStateCheck } from "./scene-input-state.ts";

const MAX_COMPOSITION_VISITS = 67_108_864;
const identity = (path: string): string => foldId(documentId(path));
type Prepared = Extract<PreparedManagedArtworkSourceResult, { readonly ok: true }>;

/** One build owns one live managed closure; only fingerprints survive a source switch. */
export function createSceneManagedArtwork(options: {
  readonly projectId: string;
  readonly fs: Pick<FileSystemService, "listProject" | "readProjectBounded">;
  readonly signal: ReadSignal;
  readonly checkInputState: SceneInputStateCheck | null;
}) {
  const { projectId, fs, signal, checkInputState } = options;
  const inputs = new Map<string, ArtworkSourceInput>();
  const sources = new Map<string, ReadonlyMap<string, ArtworkSourceInput>>();
  let current: Prepared | null = null;
  let currentKey: string | null = null;
  let composed = false;
  let visits = 0;
  const release = (): void => { current = null; currentKey = null; composed = false; };

  return {
    inputs: inputs as ReadonlyMap<string, ArtworkSourceInput>,
    sources: sources as ReadonlyMap<string, ReadonlyMap<string, ArtworkSourceInput>>,
    release,
    async crop(sample: ManagedArtworkSample): Promise<SceneTileCrop> {
      const { source, frame, region } = sample;
      const key = identity(source);
      if (signal.aborted) throw new Error("Scene build was cancelled.");
      if (current === null || currentKey !== key) {
        release();
        const prepared = await prepareManagedArtworkSource({ projectId, sourcePath: source, fs, signal });
        if (!prepared.ok) throw new Error(prepared.message);
        const state = checkInputState === null ? { ok: true as const } : checkInputState(prepared.inputs.keys());
        if (!state.ok) throw new Error(state.message);
        for (const [path, input] of prepared.inputs) {
          const previous = inputs.get(path);
          if (previous !== undefined && (previous.sha256 !== input.sha256 || previous.byteLength !== input.byteLength)) {
            throw new Error(`${path} changed while resolving managed artwork. Build again.`);
          }
          inputs.set(path, input);
        }
        sources.set(identity(prepared.sourcePath), prepared.inputs);
        current = prepared;
        currentKey = key;
      }
      const selected = current.resolveRegion(frame, region);
      if (!selected.ok) throw new Error(selected.message);
      if (!composed) {
        if (current.compositionVisits > MAX_COMPOSITION_VISITS - visits) throw new Error("Scene artwork composition exceeds 67,108,864 pixel visits.");
        visits += current.compositionVisits;
      }
      const result = current.compose();
      if (!result.ok) throw new Error(result.message);
      composed = true;
      const image = result.frames.get(frame);
      if (image === undefined) throw new Error(`Artwork frame ${frame} was not composed.`);
      if (signal.aborted) throw new Error("Scene build was cancelled.");
      return { image, rect: selected.rect };
    },
  };
}
