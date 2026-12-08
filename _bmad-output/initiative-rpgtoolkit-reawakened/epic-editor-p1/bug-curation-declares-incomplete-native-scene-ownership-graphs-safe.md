---
id: 70
type: bug
title: "Curation declares incomplete native scene ownership graphs safe"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4429"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curation declares incomplete native scene ownership graphs safe

## Description

The scanner filters to affected identities before checking scene tile ownership and terrain links, accepting a graph the scene compiler refuses.

## Acceptance Criteria

Refuse unowned tile and unresolved terrain references before affected-use filtering, including unrelated scene references.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4429
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R27 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:295–311` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
