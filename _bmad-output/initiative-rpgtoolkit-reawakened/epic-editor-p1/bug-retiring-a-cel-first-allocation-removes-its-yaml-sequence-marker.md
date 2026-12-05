---
id: 72
type: bug
title: "Retiring a cel-first allocation removes its YAML sequence marker"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4431"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Retiring a cel-first allocation removes its YAML sequence marker

## Description

Deleting a leading - cel: field also deletes the sequence dash, leaving slot and reserved fields outside a valid sequence item.

## Acceptance Criteria

Retire cel-first block rows with comments and retain a valid reserved allocation at the same slot.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4431
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R29 is within its existing acceptance scope.
- Review evidence: `../native-data/src/tileset-edit.ts:180–186` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
