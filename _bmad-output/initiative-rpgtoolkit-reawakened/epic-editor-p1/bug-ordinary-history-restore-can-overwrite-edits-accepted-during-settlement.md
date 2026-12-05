---
id: 49
type: bug
title: "Ordinary history restore can overwrite edits accepted during settlement"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4408"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Ordinary history restore can overwrite edits accepted during settlement

## Description

The unconditional serialized-byte comparison with the confirmed expected version was removed. Ordinary restore can overwrite a newly settled user edit.

## Acceptance Criteria

Introduce an edit during final settlement and prove restore refuses without changing or saving it.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4408
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R05 is within its existing acceptance scope.
- Review evidence: `workspace.ts:479–490` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
