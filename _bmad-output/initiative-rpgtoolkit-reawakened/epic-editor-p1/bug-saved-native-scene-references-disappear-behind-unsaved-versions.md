---
id: 65
type: bug
title: "Saved native scene references disappear behind unsaved versions"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4424"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Saved native scene references disappear behind unsaved versions

## Description

Parsed scenes are keyed only by path, so an unsaved version overwrites the saved parse and both snapshots are scanned as the last version.

## Acceptance Criteria

A saved use removed only in the unsaved buffer remains reported with saved origin and protects recovery.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4424
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R22 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:127–130,278` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
