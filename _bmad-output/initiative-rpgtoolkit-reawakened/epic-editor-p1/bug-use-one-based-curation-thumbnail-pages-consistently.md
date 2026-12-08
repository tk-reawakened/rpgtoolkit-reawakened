---
id: 42
type: bug
title: "Use one-based curation thumbnail pages consistently"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4401"
tracker_status: in-progress
status: in-progress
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
