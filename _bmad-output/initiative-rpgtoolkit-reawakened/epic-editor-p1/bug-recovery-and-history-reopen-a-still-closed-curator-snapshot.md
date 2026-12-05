---
id: 90
type: bug
title: "Recovery and History reopen a still-closed curator snapshot"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4449"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Recovery and History reopen a still-closed curator snapshot

## Description

Cancel the curator and then choose a protected saved version from VS Code History in the same game. Cancel sets the cached session's `closed` flag, but only the `open` action clears it. The `history-review` or `recover` request can successfully prepare a fresh review and still return `closed: true`; the panel calls `onClose` on that snapshot and disposes the review before it can be confirmed.

## Acceptance Criteria

After Cancel, fresh history-review and recover requests must reopen the cached session and remain visible through confirmation.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4449
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation.ts:635-644` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
