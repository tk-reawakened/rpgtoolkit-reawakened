---
id: 132
type: bug
title: "Preserve gallery rendering across curator entry and return"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4492"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Preserve gallery rendering across curator entry and return

## Description

Gallery remount gets blank canvases because painting/scroll effects do not rerun; the new CommandScope also loses the autotile root ref.

## Acceptance Criteria

Verify: Keep gallery mounted while a focused curator is open, or explicitly repaint/restore on reattachment, and reconnect the autotile canvas root.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S6: `packages/editor-ui/src/tileset-browser.tsx:302–311`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4492
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
