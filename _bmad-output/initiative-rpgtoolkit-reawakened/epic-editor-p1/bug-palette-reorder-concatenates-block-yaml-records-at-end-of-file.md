---
id: 71
type: bug
title: "Palette reorder concatenates block YAML records at end of file"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4430"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Palette reorder concatenates block YAML records at end of file

## Description

Moving the final block record without a trailing newline moves its missing separator too, joining it to the next record and rejecting a valid edit.

## Acceptance Criteria

Reorder EOF block sequences with and without final newline while preserving comments and valid YAML.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4430
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R28 is within its existing acceptance scope.
- Review evidence: `../native-data/src/tileset-edit.ts:63–74` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
