---
id: 53
type: bug
title: "One game’s curator can discard another game’s failed buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4412"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# One game’s curator can discard another game’s failed buffer

## Description

The snapshot lists every workspace pending buffer and discard-accepted does not check the checkpoint’s original game owner.

## Acceptance Criteria

Use two declared games in one workspace; each lists and can discard only its own failed buffer.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4412
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R09 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:536–539,562–567` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
