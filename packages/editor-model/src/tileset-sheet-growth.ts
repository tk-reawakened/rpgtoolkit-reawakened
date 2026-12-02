import { ASSET_FOLDERS, foldPath, type TileBitmapCell } from "@tk-reawakened/core";
import { platformError, type FileSystemService, type PlatformResult } from "@tk-reawakened/platform-services";
import { tileSourceOf } from "./board-tools.ts";
import type { CheckpointGroup, CheckpointGroups } from "./checkpoint-groups.ts";
import { withTilesetProjectWriteLock } from "./project-path-write-lock.ts";
import { linkFor, referencePath, type ProjectLayout } from "./reserved-folders.ts";
import { tileBitmapCodec } from "./tile-bitmap-document.ts";
import { tilesetArtCodec } from "./tileset-art-document.ts";

export interface TilesetSheetGrowth {
  readonly tilesetPath: string;
  readonly bitmapPath: string;
  readonly width: number;
  readonly height: number;
}

export type TilesetSheetGrowthAction = (bitmapPath: string, width: number, height: number) => Promise<PlatformResult<CheckpointGroup>>;

/** Review growth using saved files. The checkpoint refuses a changed/open dirty revision instead of replacing it. */
export function growTilesetSheet(options: {
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly projectId: string;
  readonly layout: ProjectLayout;
  readonly checkpoints: Pick<CheckpointGroups, "commit">;
  readonly request: TilesetSheetGrowth;
}): Promise<PlatformResult<CheckpointGroup>> {
  const { fs, projectId, checkpoints, layout, request } = options;
  const { tilesetPath, bitmapPath, width, height } = request;
  return withTilesetProjectWriteLock(projectId, async () => {
    const tilesetLink = linkFor(layout, "tiles", tilesetPath);
    if (!tilesetLink.inside || !/\.tst$/i.test(tilesetPath)
      || !linkFor(layout, "bitmaps", bitmapPath).inside || !/\.tbm$/i.test(bitmapPath)) {
      return platformError("invalid-path", "Choose a tileset and a tile bitmap in the same game's asset folders.");
    }
    const [savedTileset, savedBitmap] = await Promise.all([fs.readProject(projectId, tilesetPath), fs.readProject(projectId, bitmapPath)]);
    if (!savedTileset.ok) return savedTileset;
    if (!savedBitmap.ok) return savedBitmap;
    const tst = tilesetArtCodec.read(savedTileset.value, tilesetPath);
    const tbm = tileBitmapCodec.read(savedBitmap.value, bitmapPath);
    if (!tst.ok) return platformError("invalid-request", tst.error.message);
    if (!tbm.ok) return platformError("invalid-request", tbm.error.message);
    const tileset = tst.value;
    const bitmap = tbm.value;
    const refusal = tilesetArtCodec.readOnlyReason(tileset, savedTileset.value) ?? tileBitmapCodec.readOnlyReason(bitmap, savedBitmap.value);
    if (refusal !== null) return platformError("invalid-request", refusal.message);
    const resize = { type: "set-bitmap-size", width, height } as const;
    const resized = tileBitmapCodec.apply(bitmap, resize);
    const invalidResize = tileBitmapCodec.refuse(resized, resize, bitmap);
    if (invalidResize !== null) return platformError("invalid-request", invalidResize.message);
    if (bitmap.width < 1 || bitmap.height < 1 || width < bitmap.width || height < bitmap.height) {
      return platformError("invalid-request", "Growth must preserve every existing sheet cell.");
    }
    const foldedTilesetPath = foldPath(tilesetPath);
    // A leading type folder is stripped by the runtime. For Tiles/Tiles/…, include the outer folder explicitly.
    const referenceNamesTileset = (reference: string): boolean => foldPath(referencePath(layout, "tiles", reference)) === foldedTilesetPath;
    const slotReference = referenceNamesTileset(tilesetLink.reference) ? tilesetLink.reference : `${ASSET_FOLDERS.tiles}\\${tilesetLink.reference}`;
    if (!referenceNamesTileset(slotReference)) {
      return platformError("invalid-request", `The new cells cannot reference ${tilesetPath} exactly.`);
    }
    for (let x = 0; x < bitmap.width; x += 1) {
      for (let y = 0; y < bitmap.height; y += 1) {
        const reference = bitmap.cells[x * (bitmap.height + 1) + y]!.tile;
        if (reference === "") continue;
        const source = tileSourceOf(reference);
        if (source === null || !referenceNamesTileset(source.file)
          || source.index === null || source.index < 1 || source.index > tileset.tiles.length) {
          return platformError("invalid-request", `Column ${x + 1}, row ${y + 1} is not a slot in ${tilesetPath}.`);
        }
      }
    }
    const added = width * height - bitmap.width * bitmap.height;
    if (tileset.tiles.length + added > 32_767) {
      return platformError("invalid-request", "Growth would exceed the maximum of 32767 legacy tile slots.");
    }
    const size = tileset.detail.size;
    if (size !== 16 && size !== 32) return platformError("invalid-request", "This tileset's tile size is not editable.");
    const append = { type: "append-tileset-tile", size, rgba: Array<number>(size * size * 4).fill(0) } as const;
    // Use the regular tileset's storage rules for a transparent tile, including indexed and RGB key colours.
    const appended = tilesetArtCodec.apply(tileset, append);
    const blank = appended.tiles[tileset.tiles.length];
    if (blank === undefined) return platformError("invalid-request", tilesetArtCodec.refuse(appended, append, tileset)?.message ?? "Cannot append transparent tiles.");
    const tiles = appended.tiles.slice();
    const cells: TileBitmapCell[] = resized.cells.slice();
    let slot = tileset.tiles.length;
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) {
        if (x < bitmap.width && y < bitmap.height) continue;
        if (slot > tileset.tiles.length) tiles.push(blank);
        cells[x * (height + 1) + y] = { tile: `${slotReference}${++slot}`, r: 0, g: 0, b: 0 };
      }
    }
    const encodedTileset = tilesetArtCodec.write({ ...appended, tiles });
    const encodedBitmap = tileBitmapCodec.write({ ...resized, cells });
    if (!encodedTileset.ok) return platformError("invalid-request", encodedTileset.error.message);
    if (!encodedBitmap.ok) return platformError("invalid-request", encodedBitmap.error.message);
    const roundtrip = tileBitmapCodec.read(encodedBitmap.value, bitmapPath);
    if (!roundtrip.ok || cells.some((cell, i) => roundtrip.value.cells[i]?.tile !== cell.tile)) {
      return platformError("invalid-request", "A new tile reference cannot be stored exactly in this tile bitmap.");
    }
    // Write pixels before publishing the layout that points to the newly appended slots (ADR 0022 D4/D12).
    return checkpoints.commit([
      { path: tilesetPath, bytes: encodedTileset.value, expectedBefore: savedTileset.value },
      { path: bitmapPath, bytes: encodedBitmap.value, expectedBefore: savedBitmap.value, dependsOn: [tilesetPath] },
    ]);
  });
}
