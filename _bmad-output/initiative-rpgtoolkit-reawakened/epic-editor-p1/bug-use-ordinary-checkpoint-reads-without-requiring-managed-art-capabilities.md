---
id: 114
type: bug
title: "Use ordinary checkpoint reads without requiring managed-art capabilities"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4474"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Use ordinary checkpoint reads without requiring managed-art capabilities

## Description

Ordinary confirmation and unchanged recovery prerequisites require readProjectBounded, so actual VS Code cannot confirm existing TST/ISO/GPH/native palette edits.

## Acceptance Criteria

Verify: Use size-checked ordinary reads for ordinary checkpoint content and closed-target rereads; keep managed artwork strictly bounded. Prove real-adapter confirmation, not merely donor loading.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L1: `packages/editor-model/src/checkpoint-groups.ts:422–435,1115`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4474
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
