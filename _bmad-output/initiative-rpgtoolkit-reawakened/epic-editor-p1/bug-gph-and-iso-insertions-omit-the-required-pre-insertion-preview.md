---
id: 59
type: bug
title: "GPH and ISO insertions omit the required pre-insertion preview"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4418"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# GPH and ISO insertions omit the required pre-insertion preview

## Description

Wildcard imports insert resolved files immediately into the draft. The public protocol has no ordered decoded preview and explicit accept/cancel step; converted ISO insertion needs the same gate.

## Acceptance Criteria

Show decoded ordered matches or converted ISO pixels before staging; cancel leaves draft unchanged and acceptance is one Undo step.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4418
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R16 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:283–301` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
