---
id: 153
type: bug
title: "Canonicalize nested native curation generated-output paths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4513"
tracker_status: in-progress
hitl: false
risk: medium
---

# Canonicalize nested native curation generated-output paths

## Description

Native curation constructs filesystem paths from linkFor legacy references without replacing backslashes. A valid Tiles/forest/ground.tst binding becomes Tiles/forest\ground.tst and is refused by the output inspector although the scene builder accepts it. Evidence: d8d6f3e204, packages/editor-model/src/tileset-curation-native.ts:220-226; independent blind review. Prove nested still and animated output bindings, including canonical TAN paths.

## Acceptance Criteria

- Nested still and animated native outputs use canonical slash-separated filesystem paths.
- Curation and the existing scene builder agree on TST and TAN destinations.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4513
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
