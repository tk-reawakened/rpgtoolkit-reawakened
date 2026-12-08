---
id: 45
type: bug
title: "Curation checkpoint locking can deadlock native authoring"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4404"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Curation checkpoint locking can deadlock native authoring

## Description

Curation enters the checkpoint queue before taking project locks; native creation and retry take those locks before the queue. Overlap can leave each operation waiting for the other.

## Acceptance Criteria

Coordinate both operations without sleeps and prove both finish with project-lock-first ordering.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4404
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R01 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:1382–1387` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
