import type { Rect } from "../ports/draw.ts";

const CELL = 32;
/** With this many items or fewer, or for the rest after the broad ones are set aside, a plain scan wins. */
const LINEAR_LIMIT = 8;
/** An item touching more grid cells than this is scanned on every query instead of being bucketed. */
const BROAD_CELLS = 16;

/** Optional diagnostics sink: counts index builds, bucket work and the candidates tested against query rectangles. */
export type RectIndexStats = {
  imageCandidateVisits: number;
  imageIndexBuilds: number;
  /** Bucket arrays allocated. */
  imageIndexBuckets: number;
  /** Item references written into buckets. */
  imageIndexEntries: number;
};

/**
 * Deterministic index over screen-space rectangles. Small items sit in a uniform grid and are found
 * by the cells a query touches; broad items (viewport-sized or larger, bucketing would cost more than
 * it saves) and tiny item sets are scanned on every query. Candidates are tested exactly and returned
 * in their original item order, so results equal a full scan. Items and queries outside the grid
 * clamp to its edge cells, which keeps every true overlap discoverable. Empty rectangles (no width or
 * no height) never match and an empty query matches nothing, with the same answer whatever the item
 * count. No clock, randomness or hashing is involved.
 */
export type RectIndex<T> = {
  readonly items: readonly T[];
  /** Items overlapping [left, right) x [top, bottom), in original order. */
  query(left: number, top: number, right: number, bottom: number): readonly T[];
  /** True when an overlapping item satisfies the predicate (stops at the first). */
  some(left: number, top: number, right: number, bottom: number, predicate: (item: T) => boolean): boolean;
};

export function createRectIndex<T>(
  items: readonly T[],
  rectOf: (item: T) => Rect,
  width: number,
  height: number,
  stats?: RectIndexStats,
): RectIndex<T> {
  if (stats !== undefined) stats.imageIndexBuilds += 1;
  const rects = items.map(rectOf);
  const overlaps = (r: Rect, left: number, top: number, right: number, bottom: number): boolean =>
    r.w > 0 && r.h > 0 && right > left && bottom > top
    && r.x < right && r.x + r.w > left && r.y < bottom && r.y + r.h > top;

  const cols = Math.max(1, Math.ceil(width / CELL));
  const rows = Math.max(1, Math.ceil(height / CELL));
  const clampX = (value: number): number => Math.min(cols - 1, Math.max(0, Math.floor(value / CELL)));
  const clampY = (value: number): number => Math.min(rows - 1, Math.max(0, Math.floor(value / CELL)));

  // Ascending item numbers scanned on every query, and those bucketed in the grid.
  const scanned: number[] = [];
  const gridded: number[] = [];
  if (items.length <= LINEAR_LIMIT) {
    for (let i = 0; i < items.length; i += 1) scanned.push(i);
  } else {
    for (let i = 0; i < items.length; i += 1) {
      const r = rects[i]!;
      if (r.w <= 0 || r.h <= 0) continue;
      const cells = (clampX(r.x + r.w - 1) - clampX(r.x) + 1) * (clampY(r.y + r.h - 1) - clampY(r.y) + 1);
      (cells > BROAD_CELLS ? scanned : gridded).push(i);
    }
    if (gridded.length <= LINEAR_LIMIT) {
      for (const i of gridded) scanned.push(i);
      scanned.sort((a, b) => a - b);
      gridded.length = 0;
    }
  }

  let buckets: Array<number[] | undefined> | undefined;
  let seen: Uint32Array | undefined;
  if (gridded.length > 0) {
    const grid: Array<number[] | undefined> = new Array(cols * rows);
    for (const i of gridded) {
      const r = rects[i]!;
      const x1 = clampX(r.x + r.w - 1);
      const y1 = clampY(r.y + r.h - 1);
      for (let y = clampY(r.y); y <= y1; y += 1) {
        for (let x = clampX(r.x); x <= x1; x += 1) {
          const at = y * cols + x;
          if (grid[at] === undefined) {
            grid[at] = [];
            if (stats !== undefined) stats.imageIndexBuckets += 1;
          }
          grid[at]!.push(i);
          if (stats !== undefined) stats.imageIndexEntries += 1;
        }
      }
    }
    buckets = grid;
    seen = new Uint32Array(items.length);
  }
  let stamp = 0;

  /** Visits overlapping items; stops and returns true as soon as `visit` returns true. Order is not guaranteed. */
  const walk = (left: number, top: number, right: number, bottom: number, visit: (index: number) => boolean): boolean => {
    if (right <= left || bottom <= top) return false;
    for (const index of scanned) {
      if (stats !== undefined) stats.imageCandidateVisits += 1;
      if (overlaps(rects[index]!, left, top, right, bottom) && visit(index)) return true;
    }
    if (buckets === undefined || seen === undefined) return false;
    stamp += 1;
    const x1 = clampX(right - 1);
    const y1 = clampY(bottom - 1);
    for (let y = clampY(top); y <= y1; y += 1) {
      for (let x = clampX(left); x <= x1; x += 1) {
        const bucket = buckets[y * cols + x];
        if (bucket === undefined) continue;
        for (const index of bucket) {
          if (seen[index] === stamp) continue;
          seen[index] = stamp;
          if (stats !== undefined) stats.imageCandidateVisits += 1;
          if (overlaps(rects[index]!, left, top, right, bottom) && visit(index)) return true;
        }
      }
    }
    return false;
  };
  return {
    items,
    query(left, top, right, bottom) {
      const hits: number[] = [];
      walk(left, top, right, bottom, (index) => { hits.push(index); return false; });
      if (hits.length > 1 && buckets !== undefined) hits.sort((a, b) => a - b);
      return hits.map((index) => items[index]!);
    },
    some(left, top, right, bottom, predicate) {
      return walk(left, top, right, bottom, (index) => predicate(items[index]!));
    },
  };
}
