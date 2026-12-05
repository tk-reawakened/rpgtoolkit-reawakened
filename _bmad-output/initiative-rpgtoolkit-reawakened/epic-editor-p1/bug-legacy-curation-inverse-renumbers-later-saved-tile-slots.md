---
id: 62
type: bug
title: "Legacy curation inverse renumbers later saved tile slots"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4421"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Legacy curation inverse renumbers later saved tile slots

## Description

For recorded [A]→[A,B] and later saved [A,B,C], inverse emits [A,C], moving C from slot 3 to slot 2.

## Acceptance Criteria

Preserve the saved slot floor and original indices, including later append after deletion and maximum-count boundaries.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4421
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R19 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:277–281` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
