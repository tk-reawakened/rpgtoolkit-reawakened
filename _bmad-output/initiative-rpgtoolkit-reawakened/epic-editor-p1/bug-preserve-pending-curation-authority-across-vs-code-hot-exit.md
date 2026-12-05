---
id: 117
type: bug
title: "Preserve pending curation authority across VS Code hot exit"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4477"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Preserve pending curation authority across VS Code hot exit

## Description

A failed reviewed buffer is backed up without pending provenance. After restart, generic Keep Local then Save can publish it without fresh review.

## Acceptance Criteria

Verify: Persist pending group/edit provenance in the hot-exit backup and restore Save/Save As guards before exposing the adopted recovered model.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L4: `packages/editor-model/src/workspace.ts:295–307; packages/host-vscode/src/custom-editor.ts backup/recovery`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4477
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
