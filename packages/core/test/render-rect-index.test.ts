// The rect index must answer identically below and above its small-set cutoff (E-31 coverage).
import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";

import { createRectIndex, type RectIndexStats } from "../src/render/rect-index.ts";

type Item = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

const stats = (): RectIndexStats => ({ imageCandidateVisits: 0, imageIndexBuilds: 0, imageIndexBuckets: 0, imageIndexEntries: 0 });

// Item numbers are the expectations below.
const BASE: readonly Item[] = [
  { x: 0, y: 0, w: 64, h: 64 }, // 0 spans x=32
  { x: 32, y: 0, w: 0, h: 16 }, // 1 no width, sitting on x=32
  { x: 40, y: 40, w: 20, h: 0 }, // 2 no height
  { x: 100, y: 100, w: 32, h: 32 }, // 3
  { x: -50, y: -50, w: 40, h: 40 }, // 4 outside the grid
  { x: 20, y: 0, w: 30, h: 30 }, // 5 spans x=32
  { x: 100, y: 0, w: 10, h: 10 }, // 6 later grid cell than 7
  { x: 0, y: 0, w: 10, h: 10 }, // 7
];
// Far from every query below, so they only change how many items the index holds.
const FILLERS: readonly Item[] = Array.from({ length: 8 }, (_, i) => ({ x: 512 + i * 40, y: 400, w: 8, h: 8 }));

const CASES: ReadonlyArray<{ readonly name: string; readonly q: readonly [number, number, number, number]; readonly ids: readonly number[] }> = [
  { name: "empty query at an item's x edge", q: [32, 0, 32, 16], ids: [] },
  { name: "empty query with no height", q: [0, 8, 16, 8], ids: [] },
  { name: "inverted query", q: [64, 64, 0, 0], ids: [] },
  { name: "empty items never match, even inside a query", q: [30, 0, 34, 4], ids: [0, 5] },
  { name: "items keep their original order across grid cells", q: [0, 0, 128, 10], ids: [0, 5, 6, 7] },
  { name: "whole area", q: [0, 0, 200, 200], ids: [0, 3, 5, 6, 7] },
  { name: "off-grid item and query", q: [-60, -60, -20, -20], ids: [4] },
  { name: "no overlap", q: [300, 300, 340, 340], ids: [] },
];

for (const [label, items] of [["8 items (scan)", BASE], ["16 items (grid)", [...BASE, ...FILLERS]]] as const) {
  test(`rect index with ${label} returns fixed answers, rejecting empty queries and items`, () => {
    const index = createRectIndex(items, (item) => item, 640, 480);
    for (const { name, q, ids } of CASES) {
      deepEqual(index.query(...q).map((item) => items.indexOf(item)), ids, name);
      equal(index.some(...q, () => true), ids.length > 0, `${name} (some)`);
    }
    equal(index.some(0, 0, 200, 200, (item) => item === items[3]), true);
    equal(index.some(0, 0, 90, 90, (item) => item === items[3]), false, "a predicate only sees overlapping items");
  });
}

test("repeated entries keep their multiplicity and position", () => {
  const same: Item = { x: 5, y: 5, w: 10, h: 10 };
  const items = [same, ...FILLERS, same];
  const index = createRectIndex(items, (item) => item, 640, 480);
  deepEqual(index.query(0, 0, 32, 32).length, 2);
  equal(index.query(0, 0, 32, 32)[0], same);
});

test("broad and giant items are scanned, not bucketed, and merge in item order", () => {
  const counters = stats();
  const items: Item[] = [
    { x: 600, y: 0, w: 8, h: 8 },
    { x: 0, y: 0, w: 1536, h: 1024 }, // viewport-sized
    ...FILLERS,
    { x: -100000, y: -100000, w: 300000, h: 300000 }, // giant, mostly off-grid
    { x: 10, y: 10, w: 8, h: 8 },
  ];
  const index = createRectIndex(items, (item) => item, 1536, 1024, counters);
  equal(counters.imageIndexBuilds, 1);
  // The eleven small items occupy one cell each; the two broad ones add no bucket entries.
  equal(counters.imageIndexEntries, 10, "only small items are written into buckets");
  deepEqual(index.query(0, 0, 32, 32).map((item) => items.indexOf(item)), [1, 10, 11], "broad items interleave with grid hits by item number");
  deepEqual(index.query(600, 0, 640, 40).map((item) => items.indexOf(item)), [0, 1, 10]);
});

test("a set made only of broad items allocates no grid at all", () => {
  const counters = stats();
  const items: Item[] = Array.from({ length: 9 }, () => ({ x: 0, y: 0, w: 1536, h: 1024 }));
  const index = createRectIndex(items, (item) => item, 1536, 1024, counters);
  equal(counters.imageIndexBuckets, 0);
  equal(counters.imageIndexEntries, 0);
  equal(index.query(0, 0, 32, 32).length, 9);
  equal(counters.imageCandidateVisits, 9, "one plain scan, no more");
});
