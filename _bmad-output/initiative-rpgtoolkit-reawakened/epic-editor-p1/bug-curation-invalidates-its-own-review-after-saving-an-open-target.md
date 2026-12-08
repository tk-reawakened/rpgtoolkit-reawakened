---
id: 46
type: bug
title: "Curation invalidates its own review after saving an open target"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4405"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Curation invalidates its own review after saving an open target

## Description

Retiring saved Undo increments the document revision after the acceptance callback pins it. A successful first open-file Save makes the next target stale.

## Acceptance Criteria

Publish two targets with the first open; preserve exact owned revision transitions and reject intervening user edits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4405
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R02 is within its existing acceptance scope.
- Review evidence: `workspace.ts:499–505,516–524` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
