---
id: 120
type: bug
title: "Keep YAML anchors attached to reordered native members"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4480"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Keep YAML anchors attached to reordered native members

## Description

Reordering [&grass {tile: A}, {tile: B}] leaves the anchor at its old position and silently changes a terrain use: *grass from A to B.

## Acceptance Criteria

Verify: Move complete anchored records and prove parsed terrain rules and existing allocations remain unchanged.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F1: `packages/native-data/src/tileset-edit.ts:67–76`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4480
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- A flow item's span starts at its attached anchor/tag/comment and a block item's span at the `seq-item-ind` dash: `packages/native-data/src/tileset-edit.ts:54-65`; reorder moves those complete spans: `:97-110`.
- Covering test: `packages/native-data/test/tileset-edit.test.ts:53`. `node --test packages/native-data/test/tileset-edit.test.ts` -> 13 pass, 0 fail (1106.6 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4480 closed as completed the same day. No product code change was required.
