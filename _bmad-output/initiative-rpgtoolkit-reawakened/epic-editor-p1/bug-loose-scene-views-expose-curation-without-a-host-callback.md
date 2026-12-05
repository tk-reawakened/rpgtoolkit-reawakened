---
id: 75
type: bug
title: "Loose scene views expose curation without a host callback"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4434"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Loose scene views expose curation without a host callback

## Description

The availability guard distinguishes null but not undefined, exposing curation in a loose scene whose host does not provide the callback.

## Acceptance Criteria

Exercise loose-scene host UI without a curation callback and keep the action unavailable.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4434
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R33 is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/terrain-scene-view.tsx, curation callback availability` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
