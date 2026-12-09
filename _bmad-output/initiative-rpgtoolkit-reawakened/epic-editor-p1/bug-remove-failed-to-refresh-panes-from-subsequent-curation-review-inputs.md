---
id: 184
type: bug
title: "Remove failed-to-refresh panes from subsequent curation review inputs"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4548"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Remove failed-to-refresh panes from subsequent curation review inputs

## Description and acceptance

Cleared pane remains in readPaths and can appear as a replacement in later unrelated review. Rebuild live dependencies and prove honest review after partial refresh.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4548
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/src/tileset-curation.ts:612–627`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `packages/editor-model/test/tileset-curation.test.ts:850` ("unrelated recovery drops a pane that cannot reopen from later draft review inputs") fails one pane's reopen, then asserts a later unrelated review lists only the still-live pane and never represents the stale pane as a replacement. `readPaths` is rebuilt from the live dependency set.
- Same run: 119 pass, 0 fail (1478 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4548 closed as completed. No product code change was required.
