---
id: 127
type: bug
title: "Protect a curator draft from commands in another live panel"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4487"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Protect a curator draft from commands in another live panel

## Description

Panels share a mutable game session with independent snapshots. B can have Open refused by A’s draft and still Cancel away A’s work.

## Acceptance Criteria

Verify: Give the shared session a single active receiving-view lease with explicit disposal/resume, or equivalent safe isolation; rejected panels cannot mutate another draft.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S1: `packages/host-vscode/src/tileset-curation-host.ts:31–42`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4487
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
