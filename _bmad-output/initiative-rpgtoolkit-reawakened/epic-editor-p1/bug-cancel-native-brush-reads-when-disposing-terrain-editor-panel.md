---
id: 155
type: bug
title: "Cancel native brush reads when disposing the terrain editor panel"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4515"
tracker_status: in-progress
hitl: false
risk: medium
---

# Cancel native brush reads when disposing the terrain editor panel

## Description

Adding curator lease release replaced rather than retained cancelBrushRequests in native scene panel disposal. In-flight brush preparation/stamp reads and subscriptions remain active until their awaited work completes. Evidence: d8d6f3e204, packages/host-vscode/src/native-terrain-text-editor.ts:456-461 and controllers at :230-243; blind and verification reviews. Retain both lease release and brush cancellation; assert actual abort on close.

## Acceptance Criteria

- Disposing a terrain panel aborts pending brush reads and releases the curator lease.
- Late completion cannot publish stale brush results after disposal.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4515
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
