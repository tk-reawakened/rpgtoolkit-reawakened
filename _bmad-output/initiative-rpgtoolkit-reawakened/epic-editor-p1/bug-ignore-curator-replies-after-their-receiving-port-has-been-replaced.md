---
id: 172
type: bug
title: "Ignore curator replies after their receiving port has been replaced"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4532"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Ignore curator replies after their receiving port has been replaced

## Description

The post-await receiver check was removed, allowing a superseded result or failure to overwrite replacement-pane state or close it.

## Acceptance Criteria

- Delay an already-produced reply, replace the port, deliver old success/error/closed results, and preserve the new surface. Denied local Cancel remains usable.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4532
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-ui/src/tileset-curation-panel.tsx:184–193`.
