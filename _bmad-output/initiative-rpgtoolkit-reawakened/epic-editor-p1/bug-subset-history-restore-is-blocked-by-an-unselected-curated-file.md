---
id: 57
type: bug
title: "Subset history restore is blocked by an unselected curated file"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4416"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Subset history restore is blocked by an unselected curated file

## Description

Protection is checked across the entire source checkpoint before applying the requested file selection. An unrelated protected file blocks a safe selected restore.

## Acceptance Criteria

Restore an unprotected file from a mixed checkpoint while leaving its unselected protected tileset unchanged.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4416
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R13 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:1242–1248` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
