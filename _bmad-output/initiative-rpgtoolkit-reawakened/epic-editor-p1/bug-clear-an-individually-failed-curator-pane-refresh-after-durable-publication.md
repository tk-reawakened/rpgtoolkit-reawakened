---
id: 173
type: bug
title: "Clear an individually failed curator pane refresh after durable publication"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4533"
tracker_status: in-progress
status: in-progress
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
