// The rect index must answer exactly like a full scan, in item order, for any rectangles (E-31 coverage).
import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";

import { createRectIndex } from "../src/render/rect-index.ts";

type Item = { readonly id: number; readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** Deterministic linear-congruential generator; the test never uses a clock or Math.random. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeItems(count: number, next: () => number): Item[] {
  return Array.from({ length: count }, (_, id) => ({
    id,
    // Some items sit partly or wholly outside the 640x480 grid, and some have no area.
    x: Math.floor(next() * 900) - 150,
    y: Math.floor(next() * 700) - 150,
    w: next() < 0.1 ? 0 : Math.floor(next() * 120),
    h: next() < 0.1 ? 0 : Math.floor(next() * 120),
  }));
}

const overlaps = (i: Item, l: number, t: number, r: number, b: number): boolean =>
  i.x < r && i.x + i.w > l && i.y < b && i.y + i.h > t;

for (const count of [3, 8, 9, 400]) {
  test(`rect index of ${count} items matches a full scan in order, including off-grid and empty items`, () => {
    const next = sequence(count * 7919);
    const items = makeItems(count, next);
    const stats = { imageCandidateVisits: 0 };
    const index = createRectIndex(items, (item) => ({ x: item.x, y: item.y, w: item.w, h: item.h }), 640, 480, stats);
    for (let q = 0; q < 300; q += 1) {
      const left = Math.floor(next() * 900) - 200;
      const top = Math.floor(next() * 700) - 200;
      const right = left + 1 + Math.floor(next() * 150);
      const bottom = top + 1 + Math.floor(next() * 150);
      const expected = items.filter((item) => overlaps(item, left, top, right, bottom));
      deepEqual(index.query(left, top, right, bottom).map((item) => item.id), expected.map((item) => item.id));
      const wanted = (item: Item): boolean => item.id % 3 === 0;
      equal(index.some(left, top, right, bottom, wanted), expected.some(wanted));
    }
    if (count > 8) {
      stats.imageCandidateVisits = 0;
      index.query(0, 0, 32, 32);
      equal(stats.imageCandidateVisits < count / 4, true, "a one-cell query tests a small share of the items");
    }
  });
}
