import { decodeTexture, type DecodedTexture } from "@tk-reawakened/core";
import type { NativeTileSample } from "@tk-reawakened/native-data";
import { createSceneManagedArtwork } from "./scene-managed-artwork.ts";
import type { SceneTileCrop } from "./scene-tile-slots.ts";
import { curationPathKey, type CurationProjectInputs } from "./tileset-curation-project.ts";

/** The scene builder's managed-source composer and strict raw-image decoder, over pinned review reads. */
export function createCurationArtwork(inputs: CurationProjectInputs, projectId: string) {
  const managed = createSceneManagedArtwork({ projectId, fs: inputs.fs, signal: inputs.signal, checkInputState: null });
  let image: DecodedTexture | null = null;
  let imagePath: string | null = null;
  return {
    async resolveCrop(sample: NativeTileSample): Promise<SceneTileCrop> {
      if (inputs.signal.aborted || !inputs.isCurrent()) throw new Error("Curation inputs changed; review the current project again.");
      if ("source" in sample) return managed.crop(sample);
      const key = curationPathKey(sample.file);
      const file = inputs.files.get(key);
      if (file === undefined || sample.file.startsWith("/") || sample.file.includes("\\") || sample.file.split("/").includes("..")) {
        throw new Error(`Image ${sample.file} is not in this owning game's inventory.`);
      }
      if (image === null || imagePath !== key) {
        const read = await inputs.fs.readProject(projectId, file.path);
        if (!read.ok) throw new Error(`${file.path}: ${read.error.message}`);
        if (read.value.length >= 4 && read.value[0] === 71 && read.value[1] === 73 && read.value[2] === 70 && read.value[3] === 56) {
          throw new Error(`GIF frame selection is not specified for ${file.path}.`);
        }
        const decoded = decodeTexture(read.value, file.path);
        if (!decoded.ok) throw new Error(`${file.path}: ${decoded.error.message}`);
        if (decoded.warnings.length > 0) throw new Error(`${file.path}: ${decoded.warnings.join("; ")}`);
        image = decoded.value;
        imagePath = key;
      }
      return { image, rect: sample.rect };
    },
    release(): void { managed.release(); image = null; imagePath = null; },
  };
}
