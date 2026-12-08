---
id: 102
type: bug
title: "Remaining recovery can create a copy whose palette was refused"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4461"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Remaining recovery can create a copy whose palette was refused

## Description

Interrupt an initial copy before the first write, then make a valid edit to the destination palette. Review remaining can refuse the palette as intervening content but still propose creation of the absent `.tkrtle`: only forward dependency edges are checked, and the candidate graph permits unowned standalone tiles. Confirmation creates a copy that cannot appear in either palette, even though the review already knew the insertion could not run. Do not publish an uncreated copy independently of its refused destination membership.

## Acceptance Criteria

Withhold a still-absent native copy when its destination membership cannot be published, while retaining independently recoverable bundles.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4461
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation-recovery.ts:275-282` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
