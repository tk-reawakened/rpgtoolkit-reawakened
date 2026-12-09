---
id: 115
type: bug
title: "Recheck curation target ownership after recording write intent"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4475"
tracker_status: done
status: done
hitl: false
risk: high
---

# Recheck curation target ownership after recording write intent

## Description

A new Main can claim an empty nested target folder while write-intent persistence is awaited; the old approval still writes there.

## Acceptance Criteria

Verify: Recheck the exact target owner and output claims after intent persistence, before open replacement, and at the receiving storage write.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L2: `packages/editor-model/src/checkpoint-groups.ts:1125–1134`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4475
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Ownership and current bytes are re-derived after write intent inside the receiving write: `packages/editor-model/src/checkpoint-groups.ts:1127-1149`.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:122`. `node --test packages/editor-model/test/checkpoint-groups.test.ts` -> 57 pass, 0 fail (590.9 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4475 closed as completed the same day. No product code change was required.
