---
id: 151
type: bug
title: "Isolate the native curation fixture from the packaged legacy recovery restart"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4511"
tracker_status: in-progress
hitl: false
risk: low
---

# Isolate the native curation fixture from the packaged legacy recovery restart

## Description

Installing the second native game before the legacy restart caused the strict main-file byte probe to reject the workspace, so the packaged proof never reached recovery.

## Acceptance Criteria

- Install the ordinary native fixture only when entering its native journey, after legacy restart and recovery.
- Keep managed fixtures separate and complete the real packaged curation journey.

## Evidence

bg_1079 observed two game files and a missing reload control. After moving fixture installation to the native boundary, bg_1080 performed the native restart and recovered the partial export.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4511
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
