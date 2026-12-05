---
id: 101
type: bug
title: "Native flow retirement deletes surviving member comments"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4460"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Native flow retirement deletes surviving member comments

## Description

When the copied tile is the first item of a multiline flow palette, retirement deletes everything from its opening `{` to the next item's opening `{`. For `[{tile: copy},` followed on the next line by `# Keep this note about base` and then `{tile: base}]`, the inverse silently deletes the comment about the surviving base member. Remove the retired record and necessary comma without deleting standalone comments that precede surviving records.

## Acceptance Criteria

Retire only the selected mapping and separator while preserving comments associated with surviving first, middle and last flow members.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4460
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/native-data/src/tileset-edit.ts:98-104` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
