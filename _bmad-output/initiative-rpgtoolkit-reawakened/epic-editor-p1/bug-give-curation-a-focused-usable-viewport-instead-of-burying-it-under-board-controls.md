---
id: 147
type: bug
title: "Give curation a focused usable viewport instead of burying it under board controls"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4507"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Give curation a focused usable viewport instead of burying it under board controls

## Description

Actual wide screenshot buries the curator below the board form; compact screenshot shows only its heading/toolbar between Files and Inspector, with working sets out of view.

## Acceptance Criteria

Verify: Use a focused shared native-dialog workspace for the two-set utility, keeping the board/gallery mounted and inert behind it, guarded dismissal, available height, reachable stacked panes and inspector. Preserve context/return and use existing theme.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding V1: `/tmp/tkr-1730-browser-shots/tileset-curation-wide.png; tileset-curation-compact.png`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4507
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
