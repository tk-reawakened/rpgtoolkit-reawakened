---
id: 140
type: bug
title: "Prove live packaged board refresh before restarting or reopening"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4500"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Prove live packaged board refresh before restarting or reopening

## Description

Restart clears the cache before the only pixel assertion, and manually opening the board after Return to board hides a wrong return target.

## Acceptance Criteria

Verify: Check the original warm frame after publication and the actual returned frame before any restart/manual navigation.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A2: `tools/editor-vscode-test/curation-proof.ts:178–184`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4500
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
