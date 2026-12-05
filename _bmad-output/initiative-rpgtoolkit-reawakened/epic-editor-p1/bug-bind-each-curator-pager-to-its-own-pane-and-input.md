---
id: 135
type: bug
title: "Bind each curator pager to its own pane and input"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4495"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Bind each curator pager to its own pane and input

## Description

Editing A’s page start then pressing B’s Show page pages A, because both controls share the last pane/input state.

## Acceptance Criteria

Verify: Give each pane a pending start and its own registered paging action, with cross-pane interaction regression coverage.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S9: `packages/editor-ui/src/tileset-curation-panel.tsx:285`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4495
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
