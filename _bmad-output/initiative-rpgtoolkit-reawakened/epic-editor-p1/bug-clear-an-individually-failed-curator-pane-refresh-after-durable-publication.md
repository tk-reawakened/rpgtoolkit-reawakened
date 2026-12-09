---
id: 173
type: bug
title: "Clear an individually failed curator pane refresh after durable publication"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4533"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Clear an individually failed curator pane refresh after durable publication

## Description

When recapture succeeds but openPane fails, the handler restores the old editable pane while its message says old panes are unavailable.

## Acceptance Criteria

- Fail one pane reopen after a successful write, preserve durable success, clear that stale pane, and leave a successfully refreshed other pane usable.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4533
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-model/src/tileset-curation.ts:614–633`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/editor-model/test/tileset-curation.test.ts:454` ("durable publication clears only the pane whose reopen fails") fails pane B's reopen after a successful write, keeps `published == true` and durable B bytes, clears the stale pane, and leaves pane A usable for later review.
- `node --test packages/editor-model/test/tileset-curation.test.ts`: 58 pass, 0 fail (1349 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4533 closed as completed the same day. No product code change was required.
