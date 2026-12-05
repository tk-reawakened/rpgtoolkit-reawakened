---
id: 174
type: bug
title: "Exercise matching gesture tokens through two real custom-editor receivers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4534"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Exercise matching gesture tokens through two real custom-editor receivers

## Description

The helper test supplies already-distinct scopes and cannot catch the provider assigning one document-wide scope to two views.

## Acceptance Criteria

- Resolve two views for one document, send matching local gesture tokens, and invoke native Undo callbacks to restore first-view then original values. Restoring shared scopes must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4534
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/test/custom-editor-events.test.ts:46–56`.
