---
id: 61
type: bug
title: "Native curation references never reach the Known uses review"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4420"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Native curation references never reach the Known uses review

## Description

The scanner returns native scene, recipe, membership, and allocation references separately, but the session forwards only legacy knownUses.

## Acceptance Criteria

Assert native scene field and allocation locations in the public session review and actual host UI before confirmation.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4420
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R18 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:365; tileset-curation-impact.ts:323–325` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
