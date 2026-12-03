import { deepEqual, equal, throws } from "node:assert/strict";
import { test } from "node:test";
import { createArtworkSourcePreviewBudget } from "../src/artwork-source-preview-budget.ts";

test("encoded preview budget counts each canonical image path once and enforces exact aggregate and per-file bounds", () => {
  const budget = createArtworkSourcePreviewBudget(10, 6);
  equal(budget.nextReadLimit, 6);
  equal(budget.record("art/image.png", "art/image.png", 4), true);
  equal(budget.record("art/image.png", "ART/IMAGE.PNG", 100), false);
  equal(budget.consumedBytes, 4);
  equal(budget.nextReadLimit, 6);
  equal(budget.record("second.png", "second.png", 6), true);
  equal(budget.consumedBytes, 10);
  equal(budget.remainingBytes, 0);
  equal(budget.nextReadLimit, 0);
  throws(() => budget.record("overflow.png", "overflow.png", 1), /total encoded preview budget \(managed and ordinary images\)/);

  const perFile = createArtworkSourcePreviewBudget(10, 4);
  deepEqual(perFile.nextReadLimit, 4);
  throws(() => perFile.record("too-large.png", "too-large.png", 5), /per-image 4 bytes encoded preview limit/);
});
