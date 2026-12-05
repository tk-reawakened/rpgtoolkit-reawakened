---
id: 171
type: bug
title: "Refresh curator drafts after discarding an accepted unsaved buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4531"
tracker_status: in-progress
status: in-progress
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
