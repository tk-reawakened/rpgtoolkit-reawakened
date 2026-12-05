---
id: 116
type: bug
title: "Require a palette write receipt before inverse tile deletion"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4476"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Require a palette write receipt before inverse tile deletion

## Description

After an inverse palette write leaves intended bytes but reports failure, review remaining treats the byte match as an unchanged prerequisite and permits dependent deletion without a genuine write receipt.

## Acceptance Criteria

Verify: Carry the missing-receipt requirement into confirmation and require a successful palette write plus persisted receipt before deletion.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L3: `packages/editor-model/src/tileset-curation.ts:498–501`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4476
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
