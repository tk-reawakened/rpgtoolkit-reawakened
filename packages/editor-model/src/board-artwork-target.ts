import { boardTileAt } from "./board-document.ts";
import { tileSourceOf } from "./board-tools.ts";

/** The artwork "Edit Tile Artwork" opens: a tiles-folder file and, for a tileset, its one-based tile. */
export type BoardArtworkTarget =
  | { readonly ok: true; readonly file: string; readonly tile: number | null; readonly label: string; readonly focus: { readonly x: number; readonly y: number } }
  | { readonly ok: false; readonly reason: string };

interface CellRect { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/**
 * The one tile the person is pointing at on `layer`: the tile all non-empty selected cells share, or the cursor cell's
 * when nothing on this layer is selected. Cells holding different tiles are refused rather than guessed between.
 */
export function boardArtworkTarget(
  board: Parameters<typeof boardTileAt>[0],
  layer: number,
  cursor: { readonly x: number; readonly y: number },
  selection: { readonly layer: number; readonly rect: CellRect } | null,
): BoardArtworkTarget {
  const area = selection !== null && selection.layer === layer ? selection.rect : null;
  let reference = "";
  let focus = cursor;
  if (area === null) {
    reference = boardTileAt(board, layer, cursor.x, cursor.y) ?? "";
  } else {
    for (let y = area.y0; y <= area.y1; y += 1) {
      for (let x = area.x0; x <= area.x1; x += 1) {
        const tile = boardTileAt(board, layer, x, y) ?? "";
        if (tile === "") continue;
        if (reference === "") {
          reference = tile;
          focus = { x, y };
          continue;
        }
        if (tile !== reference) return { ok: false, reason: "The selected cells hold different tiles. Select cells that hold one tile" };
      }
    }
  }
  if (reference === "") return { ok: false, reason: area === null ? "This cell has no tile" : "The selected cells have no tile" };
  const source = tileSourceOf(reference);
  if (source === null || /\.(?:iso|gph)$/i.test(source.file)) return { ok: false, reason: `${reference} has no artwork editor yet` };
  return { ok: true, file: source.file, tile: source.index, label: source.label, focus };
}
