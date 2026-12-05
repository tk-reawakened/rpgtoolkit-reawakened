---
id: 179
type: bug
title: "Clear recovered conflict state after a successful receipted curation repair"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4539"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Clear recovered conflict state after a successful receipted curation repair

## Description

saveReviewed delegates to the binary model without clearing the recovery wrapper’s pending/conflict state after a successful repair write, causing native Save to reject durable success.

## Acceptance Criteria

- Recover, explicitly review repair of malformed disk, publish and receipt it, and observe truthful native clean/conflict state without discarding newer edits.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4539
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/document-backup.ts:297–299`.
