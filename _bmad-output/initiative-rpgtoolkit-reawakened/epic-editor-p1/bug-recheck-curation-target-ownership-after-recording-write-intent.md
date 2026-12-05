---
id: 115
type: bug
title: "Recheck curation target ownership after recording write intent"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4475"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Recheck curation target ownership after recording write intent

## Description

A new Main can claim an empty nested target folder while write-intent persistence is awaited; the old approval still writes there.

## Acceptance Criteria

Verify: Recheck the exact target owner and output claims after intent persistence, before open replacement, and at the receiving storage write.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L2: `packages/editor-model/src/checkpoint-groups.ts:1125–1134`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4475
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
