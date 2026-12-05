---
id: 120
type: bug
title: "Keep YAML anchors attached to reordered native members"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4480"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Keep YAML anchors attached to reordered native members

## Description

Reordering [&grass {tile: A}, {tile: B}] leaves the anchor at its old position and silently changes a terrain use: *grass from A to B.

## Acceptance Criteria

Verify: Move complete anchored records and prove parsed terrain rules and existing allocations remain unchanged.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F1: `packages/native-data/src/tileset-edit.ts:67–76`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4480
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
