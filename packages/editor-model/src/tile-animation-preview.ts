import { BinaryReader, readTileAnimation } from "@tk-reawakened/core";
import type { BoardPicture, PreviewStorage } from "./board-preview.ts";
import { listCandidates, projectLayoutForDocumentPath } from "./reserved-folders.ts";
import { createTileSourcePreviewer, type TilePreviewPixels } from "./tile-source-preview.ts";

/** A frame cell is as wide as the widest tile: 32 pixels, or 64 for an isometric tile. */
export const TILE_ANIMATION_CELL_HEIGHT = 32;

/**
 * Every frame of the animated tile in `bytes` as one horizontal strip of equal cells, resolved and decoded as the shared
 * browser resolves tiles. An empty or unusable frame is a transparent cell, as the engine draws nothing for an empty
 * one; an unusable one is also named in `warnings`. The strip has a board picture's shape, which hosts already carry.
 */
export async function previewTileAnimation(storage: PreviewStorage, projectId: string, bytes: Uint8Array, documentPath: string): Promise<BoardPicture> {
  const read = readTileAnimation(new BinaryReader(bytes, "preview.tan"));
  if (!read.ok) return { ok: false, message: `The animated tile cannot be previewed: ${read.error.message}` };
  const { frames } = read.value;
  if (frames.length === 0) return { ok: false, message: "This animated tile has no frames yet." };
  const layout = projectLayoutForDocumentPath(documentPath);
  const listed = await listCandidates(storage, layout, "tiles", [".tst", ".iso", ".gph"]);
  const previewer = createTileSourcePreviewer(listed.candidates, async (path) => {
    const file = await storage.readProject(projectId, path);
    return file.ok ? file.value : null;
  });
  const warnings = listed.failures.map(({ path, error }) => `${path}: ${error.message}`);
  const missing = new Set<string>();
  const pictures: (TilePreviewPixels | undefined)[] = [];
  for (const frame of frames) {
    const picture = frame === "" ? undefined : await previewer.previewTile(frame);
    if (frame !== "" && picture === undefined) missing.add(frame);
    pictures.push(picture);
  }
  for (const tile of missing) warnings.push(`${tile}: the project holds no such tile, so its frames are drawn empty.`);
  const cell = Math.max(32, ...pictures.map((picture) => picture?.width ?? 0));
  const width = cell * frames.length;
  const height = TILE_ANIMATION_CELL_HEIGHT;
  const rgba = new Uint8Array(width * height * 4);
  pictures.forEach((picture, index) => {
    if (picture === undefined) return;
    for (let y = 0; y < Math.min(height, picture.height); y += 1) {
      rgba.set(picture.pixels.subarray(y * picture.width * 4, (y + 1) * picture.width * 4), (y * width + index * cell) * 4);
    }
  });
  return { ok: true, width, height, rgba, warnings, objectBounds: [] };
}
