---
id: 42
type: bug
title: "Use one-based curation thumbnail pages consistently"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4401"
tracker_status: done
status: done
hitl: false
risk: low
---

# Use one-based curation thumbnail pages consistently

## Description

The panel initializes a zero-based start and adds one to the model's already one-based position, mislabeling the sheet and refusing its default paging request.

## Acceptance Criteria

Verify: Real first and partial-final pages display correct one-based ranges; empty sets show zero tiles and valid page requests retain the selected set.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4401
- Integration correction within #1730.
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-ui/src/tileset-curation-panel.tsx:170` keeps each pane's pending page start in its own field, so thumbnail labels and paging requests stay one-based.
- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:410` (*each pane keeps its own pending page start*) — 1 pass, 0 fail; whole file 25 pass, 0 fail (1.27 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4401 closed as completed the same day. No product code change was required.
