---
id: 131
type: bug
title: "Bind shelf curation to the game currently being browsed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4491"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Bind shelf curation to the game currently being browsed

## Description

On a non-board tab in game B the shelf switches layout/session but retains game A’s curation port; the palette also exposes a no-op command without a port.

## Acceptance Criteria

Verify: Resolve curation alongside the active shelf owner/layout and disable the registered command when unavailable.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S5: `packages/host-web/src/workbench.ts:1363; packages/editor-ui/src/shell.tsx:178`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4491
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
