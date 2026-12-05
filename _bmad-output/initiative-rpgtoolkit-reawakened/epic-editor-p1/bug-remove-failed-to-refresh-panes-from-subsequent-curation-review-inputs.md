---
id: 184
type: bug
title: "Remove failed-to-refresh panes from subsequent curation review inputs"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4548"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Remove failed-to-refresh panes from subsequent curation review inputs

## Description and acceptance

Cleared pane remains in readPaths and can appear as a replacement in later unrelated review. Rebuild live dependencies and prove honest review after partial refresh.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4548
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/src/tileset-curation.ts:612–627`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.
