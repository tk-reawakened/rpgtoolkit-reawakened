---
id: 58
type: bug
title: "Completed curation attempts retain live publication authority"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4417"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Completed curation attempts retain live publication authority

## Description

curationSessions retains authority closures and captured project bytes after success, failure, and deletion. Recovery already requires fresh authority.

## Acceptance Criteria

Consume/release authority at attempt completion and deletion; stale publication cannot replay and fresh recovery still works.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4417
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R14 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:1152–1162` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
