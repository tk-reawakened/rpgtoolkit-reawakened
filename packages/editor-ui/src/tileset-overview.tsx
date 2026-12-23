import { tilesetAllTilesLayout, type TilesetArtSnapshot } from "@tk-reawakened/editor-model";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { revealInScroller } from "./reveal-in-scroller.ts";

/**
 * The whole tileset in miniature, beside the tile being drawn: a press on any tile opens that tile, and
 * with the picture focused the arrow keys, Home and End go from tile to tile.
 */
export function TilesetOverview({ snapshot, tile, onChoose }: {
  readonly snapshot: TilesetArtSnapshot;
  readonly tile: number;
  readonly onChoose: (tile: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useRef<readonly TilesetArtSnapshot["tiles"][number][]>([]);
  const size = snapshot.tileSize;
  const layout = useMemo(() => tilesetAllTilesLayout(snapshot.tiles.length, ""), [snapshot.tiles.length]);
  useLayoutEffect(() => {
    const target = canvas.current;
    const context = target?.getContext("2d");
    if (target === null || context == null || typeof ImageData === "undefined") return;
    const width = layout.width * size;
    const height = layout.height * size;
    if (target.width !== width || target.height !== height) {
      target.width = width;
      target.height = height;
      drawn.current = [];
    }
    // Only the tiles an edit replaced are redrawn, so a stroke costs one tile here and not the whole set.
    for (const cell of layout.cells) {
      const next = cell.tile === null ? undefined : snapshot.tiles[cell.tile];
      if (cell.tile === null || next === undefined || drawn.current[cell.tile] === next) continue;
      context.putImageData(new ImageData(Uint8ClampedArray.from(next.pixels), next.width, next.height), cell.x * size, cell.y * size);
    }
    drawn.current = snapshot.tiles;
  }, [layout, size, snapshot.tiles]);
  const x = tile % layout.width;
  const y = Math.floor(tile / layout.width);
  // A tile chosen with the keys may be outside the scrolled part of the sheet.
  const keyed = useRef(false);
  useLayoutEffect(() => {
    if (!keyed.current) return;
    keyed.current = false;
    revealInScroller(canvas.current?.closest(".tkr-tileset-overview-scroll") ?? null, canvas.current, { x: x * size, y: y * size, width: size, height: size });
  }, [x, y, size]);
  return <div class="tkr-tileset-overview-scroll"><div class="tkr-tileset-overview" style={{ "--tkr-sheet-columns": layout.width }}>
    <canvas ref={canvas} role="img" tabIndex={0} data-editor-commands="exclude" aria-label={`Sheet overview, tile ${tile + 1} of ${snapshot.tiles.length}`} onKeyDown={(event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const last = snapshot.tiles.length - 1;
      const next = event.key === "ArrowLeft" ? tile - 1 : event.key === "ArrowRight" ? tile + 1
        : event.key === "ArrowUp" ? tile - layout.width : event.key === "ArrowDown" ? tile + layout.width
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
      if (next === null) return;
      event.preventDefault();
      if (next >= 0 && next <= last && next !== tile) { keyed.current = true; onChoose(next); }
    }} onClick={(event) => {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const column = Math.floor((event.clientX - bounds.left) * layout.width / bounds.width);
      const row = Math.floor((event.clientY - bounds.top) * layout.height / bounds.height);
      const next = layout.cells[row * layout.width + column]?.tile ?? null;
      if (next !== null) onChoose(next);
    }} />
    <svg aria-hidden="true" viewBox={`0 0 ${layout.width} ${layout.height}`}><rect x={x} y={y} width="1" height="1" /></svg>
  </div></div>;
}
