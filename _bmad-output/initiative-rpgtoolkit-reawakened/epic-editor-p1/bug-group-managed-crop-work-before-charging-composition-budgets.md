---
id: 123
type: bug
title: "Group managed crop work before charging composition budgets"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4483"
tracker_status: done
status: done
hitl: false
risk: high
---

# Group managed crop work before charging composition budgets

## Description

34 slots alternating two 1024-square managed sources cause repeated composition across Before/After and exceed the 64-megapixel cap, while the scene builder groups these valid jobs.

## Acceptance Criteria

Verify: Reuse the existing grouped-source scheduling approach without weakening budgets or retaining unbounded decoded images. Use fast scaled work-count/output tests.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F4: `packages/editor-model/src/tileset-curation-native.ts:195–202,279–282`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4483
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Jobs are sorted managed-group first and by group across Before/After, then each grouped source is resolved once per job: `packages/editor-model/src/tileset-curation-native.ts:241-259`; duplicate target claims are refused at `:237-240`.
- Covering test: `packages/editor-model/test/tileset-curation-native.test.ts:295`. `node --test packages/editor-model/test/tileset-curation-native.test.ts` -> 8 pass, 0 fail (505.2 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4483 closed as completed the same day. No product code change was required.
