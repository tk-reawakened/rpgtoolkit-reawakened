---
id: 137
type: bug
title: "Retain checkpoint deletion after structural review protection"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4497"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Retain checkpoint deletion after structural review protection

## Description

The protected recovery branch removes Delete recovery group from older checkpoints.

## Acceptance Criteria

Verify: Keep the existing confirmed delete action while preserving the independent durable per-path protection marker.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S11: `packages/host-vscode/src/animation-commands.ts:63–71`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4497
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
