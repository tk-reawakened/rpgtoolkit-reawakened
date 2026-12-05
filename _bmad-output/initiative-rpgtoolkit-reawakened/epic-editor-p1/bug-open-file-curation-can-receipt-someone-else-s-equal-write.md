---
id: 104
type: bug
title: "Open-file curation can receipt someone else’s equal write"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4463"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Open-file curation can receipt someone else’s equal write

## Description

The curation path treats `open.save()` success as a successful reviewed write without checking whether its single-use storage authority was consumed. If another editor writes the proposed bytes after acceptance but before the binary document's save reads disk, that save recognizes the equal external version and returns success without calling `storage.writeProject`. Curation then retires Undo and persists `written` even though its receiving validator and write never ran. Require the reviewed write itself for curation saves; byte equality must not substitute for it.

## Acceptance Criteria

Require consumption of the reviewed receiving storage authority before recording a written receipt or retiring saved Undo; equal external bytes alone are not ownership.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4463
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/workspace.ts:573-583` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
