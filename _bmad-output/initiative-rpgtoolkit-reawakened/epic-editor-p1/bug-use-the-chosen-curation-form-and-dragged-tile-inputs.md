---
id: 40
type: bug
title: "Use the chosen curation form and dragged tile inputs"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4399"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Use the chosen curation form and dragged tile inputs

## Description

Native transfers omit the named destination, independent text fields share one value, and drag reorder moves the previous selection rather than the dragged tile.

## Acceptance Criteria

Verify: Model-backed UI journeys check exact saved native identities and legacy tile order, including dragging a tile other than the prior selection and preserving independent form values.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4399
- Integration correction within #1730.
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
