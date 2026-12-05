---
id: 186
type: bug
title: "Exercise authoritative-text refusal after a fresh curation capture"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4550"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Exercise authoritative-text refusal after a fresh curation capture

## Description and acceptance

Existing test hits capture invalidation and accepts generic changed error instead of authoritative text refusal. Fresh open with authoritative text before capture must assert the actual refusal.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4550
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/test/tileset-curation.test.ts:371–383`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.
