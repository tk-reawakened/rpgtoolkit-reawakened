---
id: 122
type: bug
title: "Validate generated animation destinations before native copy publication"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4482"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Validate generated animation destinations before native copy publication

## Description

A directory at a newly generated TAN path is not checked before publishing a copied animated member; the later scene rebuild fails.

## Acceptance Criteria

Verify: Validate every newly generated path with existing output ownership resolution before capture and at publication; include directory and claim collisions.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F3: `packages/editor-model/src/tileset-curation-native.ts:205–209`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4482
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
