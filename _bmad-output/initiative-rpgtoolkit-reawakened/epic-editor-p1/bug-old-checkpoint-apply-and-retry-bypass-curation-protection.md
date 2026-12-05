---
id: 50
type: bug
title: "Old checkpoint Apply and Retry bypass curation protection"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4409"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Old checkpoint Apply and Retry bypass curation protection

## Description

The generic executor rejects schema 4 but does not check protected target paths in older groups. An old same-count restore can replay without structural review.

## Acceptance Criteria

Protect a target after an older group was captured; generic Apply and Retry must refuse that target.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4409
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R06 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:867–874` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
