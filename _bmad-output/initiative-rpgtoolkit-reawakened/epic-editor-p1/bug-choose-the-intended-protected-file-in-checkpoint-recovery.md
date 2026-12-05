---
id: 136
type: bug
title: "Choose the intended protected file in checkpoint recovery"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4496"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Choose the intended protected file in checkpoint recovery

## Description

A checkpoint protecting two tilesets always routes to the first protected path, even when History was opened for the second.

## Acceptance Criteria

Verify: Default document History to its active protected path and offer an explicit protected-file picker in project recovery.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S10: `packages/host-vscode/src/history-command.ts:34–43; animation-commands.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4496
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
