---
id: 171
type: bug
title: "Refresh curator drafts after discarding an accepted unsaved buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4531"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Refresh curator drafts after discarding an accepted unsaved buffer

## Description

Fresh-review entry now admits accepted buffers, but discard only recaptures inputs. Its old pane draft and Undo history can stage discarded bytes again against restored disk.

## Acceptance Criteria

- Discard an accepted buffer from an open pane, then edit and publish; only the persisted replacement may supply the pane or draft history.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4531
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-model/src/tileset-curation.ts:731–739`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/editor-model/test/tileset-curation.test.ts:427` ("discarding an accepted buffer refreshes panes and clears discarded draft history") asserts discard restores the persisted order, clears Undo/Redo and staged state, and later publication is supplied only by the new persisted replacement.
- `node --test packages/editor-model/test/tileset-curation.test.ts`: 58 pass, 0 fail (1349 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4531 closed as completed the same day. No product code change was required.
