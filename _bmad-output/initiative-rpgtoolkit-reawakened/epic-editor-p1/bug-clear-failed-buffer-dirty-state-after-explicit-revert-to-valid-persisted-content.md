---
id: 180
type: bug
title: "Clear failed-buffer dirty state after explicit Revert to valid persisted content"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4540"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Clear failed-buffer dirty state after explicit Revert to valid persisted content

## Description

After a failed curation Save, explicit successful Revert loads valid disk bytes but #load retains #failedWrite and sets savedAt=null. The reverted document stays dirty, preventing normal fresh review despite successful explicit discard.

## Acceptance Criteria

- Successful explicit Revert adopts valid current persisted bytes as clean without inventing a successful write receipt. Invalid/missing/unreadable disk and stale receiver/head must retain the prior buffer and failure protection; background checks must not certify failed writes.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4540
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; `packages/editor-model/src/binary-document.ts:960–987`.
- [Explicit discard and authoritative-buffer contract](../../../docs/spec/editor/tileset-curation.md#confirmation-failure-and-recovery).
