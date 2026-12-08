---
id: 138
type: bug
title: "Explain numeric-reference and external-overwrite consequences before confirmation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4498"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Explain numeric-reference and external-overwrite consequences before confirmation

## Description

Acknowledgments say references may change and creation is non-atomic without explaining untouched numeric references may become invalid or a racing external file can be overwritten.

## Acceptance Criteria

Verify: Put the concrete consequences beside the fresh required acknowledgments, in plain game-author language.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S12: `packages/editor-ui/src/tileset-curation-panel.tsx:312`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4498
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
