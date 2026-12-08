---
id: 185
type: bug
title: "Reset invalid page inputs after accepted-buffer discard"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4549"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Reset invalid page inputs after accepted-buffer discard

## Description and acceptance

After discard returns to a shorter set on same path/page, an out-of-range pending input survives and Show page refuses. Reset invalid changed-pane value without losing valid other-pane input.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4549
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-ui/src/tileset-curation-panel.tsx:194–201`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.
