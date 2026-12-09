---
id: 126
type: bug
title: "Identify the failing GPH donor and physical EOF line"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4486"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Identify the failing GPH donor and physical EOF line

## Description

An incompatible donor in a wildcard batch reports only the destination; a truncated RLE donor lacks the physical EOF line in the displayed error.

## Acceptance Criteria

Verify: Surface the actual donor path and line through the existing error contract for conversion and truncated input failures.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F7: `packages/editor-model/src/tileset-curation-legacy.ts:305–307,438–442; tileset-curation.ts:333`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4486
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Conversion failures carry the actual donor path and donor index: `packages/editor-model/src/tileset-curation-legacy.ts:305-307`; truncated RLE failures include the physical EOF line: `:438-441`.
- Covering tests: `packages/editor-model/test/tileset-curation-legacy.test.ts:246,266`. `node --test packages/editor-model/test/tileset-curation-legacy.test.ts` -> 14 pass, 0 fail (330.2 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4486 closed as completed the same day. No product code change was required.
