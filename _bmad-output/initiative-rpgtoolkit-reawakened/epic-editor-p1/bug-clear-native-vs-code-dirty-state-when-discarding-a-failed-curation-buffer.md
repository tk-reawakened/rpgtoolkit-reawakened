---
id: 130
type: bug
title: "Clear native VS Code dirty state when discarding a failed curation buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4490"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Clear native VS Code dirty state when discarding a failed curation buffer

## Description

Discard accepted buffer reverts the model but leaves the native tab dirty after a failed save, prompting a save on close.

## Acceptance Criteria

Verify: Route safe discard through the real host Revert bound to the exact pending revision, retaining later user edits.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S4: `packages/editor-ui/src/tileset-curation-panel.tsx:317; packages/host-vscode/src/custom-editor.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4490
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
