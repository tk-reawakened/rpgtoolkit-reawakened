---
id: 183
type: bug
title: "Protect unrelated staged drafts when discarding another accepted curation buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4547"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Protect unrelated staged drafts when discarding another accepted curation buffer

## Description and acceptance

A game-wide accepted buffer discard clears unrelated staged panes and Undo with no warning. Refuse before discard when unrelated draft exists, or preserve it; prove no data loss.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4547
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/src/tileset-curation.ts:731–747`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.
