---
id: 124
type: bug
title: "Keep standalone YAML sequence dashes with native members"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4484"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Keep standalone YAML sequence dashes with native members

## Description

A bare dash followed by an indented tile mapping is not included in the member span, so reordering it with a flow member produces malformed YAML.

## Acceptance Criteria

Verify: Use the sequence-item token, preserve correct indentation for moves/inserts, and test mixed bare-dash and inline mappings.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F5: `packages/native-data/src/tileset-edit.ts:45–48`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4484
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
