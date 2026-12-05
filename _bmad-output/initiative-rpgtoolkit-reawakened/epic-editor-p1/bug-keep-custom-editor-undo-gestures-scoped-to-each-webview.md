---
id: 154
type: bug
title: "Keep custom-editor Undo gestures scoped to each webview"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4514"
tracker_status: in-progress
hitl: false
risk: medium
---

# Keep custom-editor Undo gestures scoped to each webview

## Description

The curation correction changed the coalescing prefix to the shared document identity. Split webviews generate independent local counters, so same-field gestures can collapse into one native Undo entry. Evidence: d8d6f3e204, packages/host-vscode/src/custom-editor.ts:1289-1298 and document-bridge.ts:256-265; three independent review lenses. Restore per-webview scope and prove two views with equal local gesture tokens remain separate Undo actions.

## Acceptance Criteria

- Equal local gesture IDs from separate webviews produce separate native Undo entries.
- Curator ownership remains scoped to its receiver without changing gesture namespaces.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4514
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
