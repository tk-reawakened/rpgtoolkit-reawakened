---
id: 56
type: bug
title: "Failed checkpoint capture can leave orphaned curation protection"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4415"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Failed checkpoint capture can leave orphaned curation protection

## Description

The durable protection marker is written before the group manifest. A failed manifest leaves ordinary History pointing to a group that never existed.

## Acceptance Criteria

Refuse manifest and marker writes independently; no target write may occur and no marker may point to an absent manifest.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4415
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R12 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:679–680` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
