---
id: 63
type: bug
title: "Native inverse retains a used copy but removes its membership and slots"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4422"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Native inverse retains a used copy but removes its membership and slots

## Description

Refusing copied-tile deletion leaves the palette inverse, which removes ownership and tombstones allocations still required by the surviving tile’s consumers.

## Acceptance Criteria

For a new consumer, changed copy, or missing receipt, retain file, membership, and allocations together.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4422
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R20 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:212–219` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
