---
id: 55
type: bug
title: "Failed curation publication discards the staged draft"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4414"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Failed curation publication discards the staged draft

## Description

Confirmation clears panes and draft Undo/Redo before checking the publication result. Even a failed first target loses the staged draft.

## Acceptance Criteria

Retain a readonly failed draft and receipts, invalidate old approval, and permit fresh reviewed recovery or explicit discard.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4414
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R11 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:470–479` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
