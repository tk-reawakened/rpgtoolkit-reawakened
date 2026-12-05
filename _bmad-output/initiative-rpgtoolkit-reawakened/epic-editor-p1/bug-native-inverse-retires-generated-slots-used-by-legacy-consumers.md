---
id: 64
type: bug
title: "Native inverse retires generated slots used by legacy consumers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4423"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Native inverse retires generated slots used by legacy consumers

## Description

Inverse eligibility checks only nativeUses by document path. A board’s generated.tst2 use does not protect the exact output slot being retired.

## Acceptance Criteria

Add a saved legacy consumer of an allocated slot and prove the dependent inverse is refused without changing its artwork.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4423
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R21 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:206–219` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
