---
id: 87
type: bug
title: "A closed scene poisons the cached owning-game curator"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4446"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# A closed scene poisons the cached owning-game curator

## Description

If a native scene is the first surface to obtain the owning game's cached curation port, the port permanently captures that panel's `disposed` check. Close the scene and reopen it or open its curator from a second scene, the legacy browser, or History: the cache returns the same port, whose model now rejects every action as if the project were closed. Cache only project-lifetime authority and enforce panel lifetime separately per receiving surface.

## Acceptance Criteria

Keep shared draft state at game scope, bind each receiving request to its own live panel, and allow a reopened or second scene to use the curator.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4446
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/native-terrain-text-editor.ts:208-220` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
