---
id: 170
type: bug
title: "Reset only the changed tileset pane’s pending page input"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4530"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Reset only the changed tileset pane’s pending page input

## Description

Choosing a different tileset whose model page start is also 1 retains the old set’s unsubmitted page number, so Show page sends an invalid number.

## Acceptance Criteria

- Type an unsubmitted large page, switch that pane to a smaller set, and prove its input resets while the other pane’s pending input remains intact.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4530
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-ui/src/tileset-curation-panel.tsx:193–199`.
