---
id: 188
type: bug
title: "Refuse curation discard when persisted bytes equal an unreceipted failed write"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4552"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Refuse curation discard when persisted bytes equal an unreceipted failed write

## Description and acceptance

Refuse before retiring the guard or reporting native Revert success when disk equals the exact unreceipted failed-write bytes. Preserve buffer and native dirty state; fresh review or a different valid persisted version must remain available.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4552
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/src/workspace.ts:1026–1032`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.
