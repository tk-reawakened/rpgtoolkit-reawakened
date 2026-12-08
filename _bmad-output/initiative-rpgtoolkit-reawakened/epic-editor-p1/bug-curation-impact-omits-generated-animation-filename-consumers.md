---
id: 69
type: bug
title: "Curation impact omits generated animation filename consumers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4428"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curation impact omits generated animation filename consumers

## Description

The output lookup indexes generated TST files but not the stable TAN paths emitted for animated native tiles. Direct board TAN references disappear from review and recovery checks.

## Acceptance Criteria

Use the real slot planner’s animation naming, report a direct generated TAN consumer, and protect its frame allocations during inverse.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4428
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R26 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:232–239` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
