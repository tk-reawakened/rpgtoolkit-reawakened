import { foldPath, TILE_BITMAP_MAGIC, type TileBitmapCell } from "@tk-reawakened/core";
import { platformError, platformOk, type FileSystemService, type PlatformResult } from "@tk-reawakened/platform-services";
import { tileSourceOf } from "./board-tools.ts";
import type { CheckpointGroups } from "./checkpoint-groups.ts";
import { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";
import { linkFor, referencePath, reservedFolder, unusableName, type ProjectLayout } from "./reserved-folders.ts";
import { tileBitmapCodec, TILE_BITMAP_MAX_TILES } from "./tile-bitmap-document.ts";
import { tilesetArtCodec } from "./tileset-art-document.ts";
import type { TilesetSheetSelection } from "./tileset-sheet.ts";

export interface SavedTilesetSheetBrush {
  readonly path: string;
  readonly reference: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export type TilesetSheetBrushAction = (bitmapPath: string, fileName: string, selection: TilesetSheetSelection, references: readonly string[]) => Promise<PlatformResult<SavedTilesetSheetBrush>>;

/** Persist only the selected layout references and tints, never copies of their tile pixels. */
export function saveTilesetSheetBrush(options: {
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly projectId: string;
  readonly layout: ProjectLayout;
  readonly checkpoints: Pick<CheckpointGroups, "commit">;
  readonly tilesetPath: string;
  readonly bitmapPath: string;
  readonly fileName: string;
  readonly selection: TilesetSheetSelection;
  readonly references: readonly string[];
}): Promise<PlatformResult<SavedTilesetSheetBrush>> {
  const { fs, projectId, layout, checkpoints, tilesetPath, bitmapPath, selection, references } = options;
  const { x0, y0, x1, y1 } = selection;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const name = options.fileName.trim();
  const fileName = /\.tbm$/i.test(name) ? name : `${name}.tbm`;
  if (name === "" || fileName.length === 4 || unusableName(fileName) !== null) {
    return Promise.resolve(platformError("invalid-path", "Choose a new tile bitmap filename."));
  }
  if (![x0, y0, x1, y1].every(Number.isInteger) || x0 < 0 || y0 < 0 || width < 1 || height < 1
    || width > TILE_BITMAP_MAX_TILES || height > TILE_BITMAP_MAX_TILES || references.length !== width * height) {
    return Promise.resolve(platformError("invalid-request", "Choose a rectangle of 1 to 40 sheet cells in each direction."));
  }
  if (!linkFor(layout, "tiles", tilesetPath).inside || !/\.tst$/i.test(tilesetPath)
    || !linkFor(layout, "bitmaps", bitmapPath).inside || !/\.tbm$/i.test(bitmapPath)) {
    return Promise.resolve(platformError("invalid-path", "Choose a tile bitmap in the same game's Bitmap folder."));
  }
  const path = `${reservedFolder(layout, "bitmaps")}/${fileName}`;
  return withTilesetProjectWriteLock(projectId, async () => {
    const existing = await fs.readProject(projectId, path);
    if (existing.ok) return platformError("invalid-path", `${fileName} already exists; choose a different name.`);
    if (existing.error.code !== "not-found") return existing;
    const [savedTileset, savedBitmap] = await Promise.all([fs.readProject(projectId, tilesetPath), fs.readProject(projectId, bitmapPath)]);
    if (!savedTileset.ok) return savedTileset;
    if (!savedBitmap.ok) return savedBitmap;
    const tst = tilesetArtCodec.read(savedTileset.value, tilesetPath);
    const tbm = tileBitmapCodec.read(savedBitmap.value, bitmapPath);
    if (!tst.ok) return platformError("invalid-request", tst.error.message);
    if (!tbm.ok) return platformError("invalid-request", tbm.error.message);
    const bitmap = tbm.value;
    if (x1 >= bitmap.width || y1 >= bitmap.height) return platformError("invalid-request", "The selection no longer fits inside the saved sheet.");
    const empty: TileBitmapCell = { tile: "", r: 0, g: 0, b: 0 };
    const cells = Array<TileBitmapCell>((width + 1) * (height + 1)).fill(empty);
    const currentPath = foldPath(tilesetPath);
    let nonempty = false;
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const cell = bitmap.cells[(x0 + x) * (bitmap.height + 1) + y0 + y]!;
        if (cell.tile !== references[y * width + x]) return platformError("invalid-request", "The sheet references changed; select the region again.");
        if (cell.tile === "") continue;
        const source = tileSourceOf(cell.tile);
        if (source === null || foldPath(referencePath(layout, "tiles", source.file)) !== currentPath
          || source.index === null || source.index < 1 || source.index > tst.value.tiles.length) {
          return platformError("invalid-request", `The selected region refers to an unavailable tile: ${cell.tile}.`);
        }
        nonempty = true;
        cells[x * (height + 1) + y] = cell;
      }
    }
    if (!nonempty) return platformError("invalid-request", "An empty selection cannot be used as a brush.");
    const encoded = tileBitmapCodec.write({ magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width, height, cells, residue: new Uint8Array() });
    if (!encoded.ok) return platformError("invalid-request", encoded.error.message);
    const saved = await checkpoints.commit([{ path, bytes: encoded.value, expectedBefore: null }]);
    if (!saved.ok) return saved;
    const outcome = saved.value.files[0]!;
    if (outcome.status !== "written") return platformError("io-error", `${path}: ${outcome.message ?? outcome.status}. See History for recovery.`);
    return platformOk({ path: outcome.path, reference: fileName, label: fileName, width, height });
  });
}
