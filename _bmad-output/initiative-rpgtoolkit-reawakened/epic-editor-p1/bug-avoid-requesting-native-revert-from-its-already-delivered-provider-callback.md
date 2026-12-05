---
id: 167
type: bug
title: "Avoid requesting native Revert from its already-delivered provider callback"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4527"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Avoid requesting native Revert from its already-delivered provider callback

## Description

Direct workbench Revert on a pending curation buffer calls discardCurationPending, which asks the workbench to issue Revert again while the original callback remains outstanding.

## Acceptance Criteria

- Run guarded discard directly inside the delivered callback, while curator-originated discard still travels through native Revert. Prove no nested workbench request and retained guards.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4527
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/custom-editor.ts:1227–1233`.
