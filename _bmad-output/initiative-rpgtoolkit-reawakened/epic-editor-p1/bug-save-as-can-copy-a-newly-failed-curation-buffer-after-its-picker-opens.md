---
id: 54
type: bug
title: "Save As can copy a newly failed curation buffer after its picker opens"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4413"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Save As can copy a newly failed curation buffer after its picker opens

## Description

Save As checks the source pending state only before the destination picker. A failed curated Save during the dialog can then be copied to another path.

## Acceptance Criteria

Introduce pending curation while the picker is open and prove no destination file is written.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4413
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R10 is within its existing acceptance scope.
- Review evidence: `workspace.ts:915–918` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
