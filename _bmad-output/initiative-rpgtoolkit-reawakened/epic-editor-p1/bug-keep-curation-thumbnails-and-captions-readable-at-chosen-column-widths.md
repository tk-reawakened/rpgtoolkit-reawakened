---
id: 148
type: bug
title: "Keep curation thumbnails and captions readable at chosen column widths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4508"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Keep curation thumbnails and captions readable at chosen column widths

## Description

Eight columns in a narrow working pane squeeze thumbnails and wrap Tile captions one character per line.

## Acceptance Criteria

Verify: Give cells usable minimum dimensions, preserve pixel preview size, place/truncate captions accessibly, and scroll the sheet rather than shrinking it illegibly.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding V2: `/tmp/tkr-1730-browser-shots/tileset-curation-wide.png; packages/editor-ui/src/tileset-curation.css`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4508
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `d8d6f3e20`, carried in PR #4473.

- Cells keep usable minimum dimensions at every column setting: `packages/editor-ui/src/tileset-curation.css:25` (grid tracks `repeat(var(--curation-columns, 8), 5rem)`), `:27` (`.tkr-curation-tile` `inline-size: 5rem; min-inline-size: 5rem`), `:29` (captions truncate with `text-overflow: ellipsis; white-space: nowrap`).
- Caption readability is asserted from the rendered geometry, not the accessible name: `tools/editor-vscode-test/curation-layout-proof.ts:4-17` checks the caption's box lies below the pixel canvas and inside the tile at both widths.
- CI-gated: `tools/browser/tests/editor-tileset-curation.spec.ts:225-245` calls `assertReadableCurationTile` at 1440×1000 and 640×900 and asserts the sheet scrolls instead of shrinking (`scrollWidth - clientWidth <= 1`). Run [48398299277](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48398299277) at `2068fc808`, job `browser (editor-web)` 148650439820 success, log `editor-tileset-curation.spec.ts:160:1 › browser host curates real legacy tilesets… (26.5s)`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4508 closed as completed the same day. No product code change was required.
