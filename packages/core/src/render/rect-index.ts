import type { Rect } from "../ports/draw.ts";

const CELL = 32;
/** At or below this many items a plain scan is cheaper than bucketing. */
const LINEAR_LIMIT = 8;

/** Optional diagnostics sink: counts candidates actually tested against a query rectangle. */
export type RectIndexStats = { imageCandidateVisits: number };

/**
 * Uniform-grid index over screen-space rectangles. Queries visit only the items bucketed in the
 * cells a query touches, test them exactly, and return them in their original item order, so
 * results equal a full scan. Items and queries outside the grid clamp to its edge cells, which
 * keeps every true overlap discoverable. No clock, randomness or hashing is involved.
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
  const rects = items.map(rectOf);
  const overlaps = (r: Rect, left: number, top: number, right: number, bottom: number): boolean =>
    r.x < right && r.x + r.w > left && r.y < bottom && r.y + r.h > top;

  if (items.length <= LINEAR_LIMIT) {
    const scan = (left: number, top: number, right: number, bottom: number, visit: (item: T) => boolean): void => {
      for (let i = 0; i < items.length; i += 1) {
        if (stats !== undefined) stats.imageCandidateVisits += 1;
        if (overlaps(rects[i]!, left, top, right, bottom) && visit(items[i]!)) return;
      }
    };
    return {
      items,
      query(left, top, right, bottom) {
        const out: T[] = [];
        scan(left, top, right, bottom, (item) => { out.push(item); return false; });
        return out;
      },
      some(left, top, right, bottom, predicate) {
        let found = false;
        scan(left, top, right, bottom, (item) => (found = predicate(item)));
        return found;
      },
    };
  }

  const cols = Math.max(1, Math.ceil(width / CELL));
  const rows = Math.max(1, Math.ceil(height / CELL));
  const clampX = (value: number): number => Math.min(cols - 1, Math.max(0, Math.floor(value / CELL)));
  const clampY = (value: number): number => Math.min(rows - 1, Math.max(0, Math.floor(value / CELL)));
  const buckets: Array<number[] | undefined> = new Array(cols * rows);
  for (let i = 0; i < items.length; i += 1) {
    const r = rects[i]!;
    // A zero-sized rect still occupies the cell holding its origin so edge cases match a full scan.
    const x1 = clampX(r.x + Math.max(r.w, 1) - 1);
    const y1 = clampY(r.y + Math.max(r.h, 1) - 1);
    for (let y = clampY(r.y); y <= y1; y += 1) {
      for (let x = clampX(r.x); x <= x1; x += 1) {
        const at = y * cols + x;
        (buckets[at] ??= []).push(i);
      }
    }
  }
  const seen = new Uint32Array(items.length);
  let stamp = 0;
  const walk = (left: number, top: number, right: number, bottom: number, visit: (index: number) => boolean): void => {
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
          if (overlaps(rects[index]!, left, top, right, bottom) && visit(index)) return;
        }
      }
    }
  };
  return {
    items,
    query(left, top, right, bottom) {
      const hits: number[] = [];
      walk(left, top, right, bottom, (index) => { hits.push(index); return false; });
      if (hits.length > 1) hits.sort((a, b) => a - b);
      return hits.map((index) => items[index]!);
    },
    some(left, top, right, bottom, predicate) {
      let found = false;
      walk(left, top, right, bottom, (index) => (found = predicate(items[index]!)));
      return found;
    },
  };
}
