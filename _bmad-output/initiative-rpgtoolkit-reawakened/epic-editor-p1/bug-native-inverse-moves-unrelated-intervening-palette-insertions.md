---
id: 67
type: bug
title: "Native inverse moves unrelated intervening palette insertions"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4426"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Native inverse moves unrelated intervening palette insertions

## Description

The inverse appends every newly added member after recorded members, turning [A,New,B,Copy] into [A,B,New].

## Acceptance Criteria

Remove the recorded copy while preserving New’s position, or refuse when the inverse cannot preserve unrelated edits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4426
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R24 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:291–300` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
