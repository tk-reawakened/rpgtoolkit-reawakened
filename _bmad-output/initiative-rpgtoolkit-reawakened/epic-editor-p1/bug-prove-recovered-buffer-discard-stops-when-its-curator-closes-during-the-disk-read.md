---
id: 176
type: bug
title: "Prove recovered-buffer discard stops when its curator closes during the disk read"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4536"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Prove recovered-buffer discard stops when its curator closes during the disk read

## Description

Current tests complete recovered discard with a live receiver and would still pass if ordinary Revert replaced the guarded receiving path.

## Acceptance Criteria

- Dispatch discard-accepted through the provider, pause its disk read, revoke the curator, and retain both recovered bytes and pending guard. Ordinary Revert substitution must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4536
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/document-backup.ts:291–295`.
