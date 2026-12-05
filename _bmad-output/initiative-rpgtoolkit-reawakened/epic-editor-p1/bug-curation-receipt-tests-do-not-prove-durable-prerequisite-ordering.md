---
id: 76
type: bug
title: "Curation receipt tests do not prove durable prerequisite ordering"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4435"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curation receipt tests do not prove durable prerequisite ordering

## Description

The test records every progress append as receipt without checking path or status. A writing record can satisfy it even if the palette written receipt is delayed until after dependent deletion.

## Acceptance Criteria

Decode durable progress at deletion time and require the palette’s exact written receipt; failed receipt persistence must prevent deletion.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4435
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R34 is within its existing acceptance scope.
- Review evidence: `test/checkpoint-groups.test.ts:136–175` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
