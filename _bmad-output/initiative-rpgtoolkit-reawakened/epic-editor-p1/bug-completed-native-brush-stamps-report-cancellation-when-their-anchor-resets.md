---
id: 113
type: bug
title: "Completed native brush stamps report cancellation when their anchor resets"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4472"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Completed native brush stamps report cancellation when their anchor resets

## Description

The real browser reports cancellation after a native region brush finishes stamping. Its success callback resets the anchor while the operation's controller remains registered until a later Promise cleanup. The layout effect mistakes that completed operation's own reset for a change cancelling pending work.

## Acceptance Criteria

Verify: A settled stamp retires its controller before publishing success and resetting the anchor. Normal browser render ordering retains the success message and does not abort the completed operation. Changing the floor, selection or target still cancels genuinely pending stamps. The real browser curates, prepares, stamps, saves and reopens the exact expected cells and pixels.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4472
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
