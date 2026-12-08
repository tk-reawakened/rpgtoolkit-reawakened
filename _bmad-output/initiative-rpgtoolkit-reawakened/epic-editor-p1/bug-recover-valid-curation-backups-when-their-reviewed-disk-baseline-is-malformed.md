---
id: 168
type: bug
title: "Recover valid curation backups when their reviewed disk baseline is malformed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4528"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Recover valid curation backups when their reviewed disk baseline is malformed

## Description

A reviewed repair can fail to save against malformed disk bytes. Recovery currently opens that baseline first and loses access to the valid backed-up buffer.

## Acceptance Criteria

- Recover the valid backup with old exact discard authority revoked; preserve its guarded pending state and permit explicit fresh repair.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4528
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/document-backup.ts:125–137`.
