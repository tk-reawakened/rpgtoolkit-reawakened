---
id: 185
type: bug
title: "Reset invalid page inputs after accepted-buffer discard"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4549"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Reset invalid page inputs after accepted-buffer discard

## Description and acceptance

After discard returns to a shorter set on same path/page, an out-of-range pending input survives and Show page refuses. Reset invalid changed-pane value without losing valid other-pane input.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4549
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-ui/src/tileset-curation-panel.tsx:194–201`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:969` ("discarding a failed accepted buffer restores a valid page input only for the shortened pane") discards a failed accepted buffer that returns to a shorter set, asserts the shortened pane's out-of-range page input resets so "Show page" works, and that the other pane's valid input is preserved.
- Page inputs are clamped to the live tile count in `packages/editor-ui/src/tileset-curation-panel.tsx:324`.
- Same run: 29 pass, 0 fail (1366 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4549 closed as completed. No product code change was required.
