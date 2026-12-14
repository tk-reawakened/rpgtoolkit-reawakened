---
title: "Measure synchronous board artwork inventory scan cost"
ticket: 214
status: done
---

## Measurement evidence

Measured the production `boardArtworkPlacements` body and its `boardTileAt`, `referencePath`, `tileSourceOf`, and `foldPath` helpers at revision `e23543c53902919bd02dc86e96bbaefc12eda54e` (the parent of the ticket-only status commit). Environment: Apple M1 Pro, Node v26.13.1 / V8 14.6.202.34; each synthetic case was warmed once and timed three times.

| Case | Dimensions / cells | Result | Median (samples) |
| --- | ---: | --- | ---: |
| Checked-in `village.brd` | 16×12×2 / 384 | 11 LUT entries; 156 matches, 100 displayed | Timing not recorded |
| Representative, all cells match | 100×100×4 / 40,000 | 40,000 counted, 100 displayed | 0.84 ms (0.70, 0.84, 0.88) |
| Maximum cells, one reference | 2048×2048×1 / 4,194,304 | 4,194,304 counted, 100 displayed | 54.19 ms (44.51, 54.19, 80.10) |
| Maximum cells, 32,768 LUT references cycled | 2048×2048×1 / 4,194,304 | 128 matches for target index 1, 100 displayed | 139.53 ms (138.65, 139.53, 141.17) |

The 40,000-cell case represents the documented ordinary scale (about 100× below the 4,194,304-cell reader guard). The full-LUT run is a stress case. This measured Node/V8 on one Apple M1 Pro only, not Chromium or slower hardware; it is not a cross-host claim. The scan runs once when opening artwork context, not per frame, so the sub-millisecond representative result is acceptable for this P3. No code change or wall-clock CI threshold is warranted.

Focused verification at the pinned revision passed: `pnpm exec tsc -b packages/editor-ui/tsconfig.json && node --test --test-name-pattern='Edit Tile Artwork keeps the exact count and a bounded list for many real placements' packages/editor-ui/test/board-view.test.ts` — 1 passed, 0 failed. See the [issue evidence comment](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5086#issuecomment-7689044127).
