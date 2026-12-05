---
id: 143
type: bug
title: "Verify generated native animation files and existing animated consumers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4503"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Verify generated native animation files and existing animated consumers

## Description

The proof checks copied tile bytes and seven TST slots but reads no TAN and all board cells are still tiles.

## Acceptance Criteria

Verify: Decode persisted copied/duplicate TANs for 4→2→4 and 7→5→7 at 5 fps, and verify an existing animated consumer after rebuilding.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A5: `tools/editor-vscode-test/native-curation-journey.ts:80–94`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4503
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
