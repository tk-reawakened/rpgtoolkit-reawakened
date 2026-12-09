---
id: 142
type: bug
title: "Confirm and reopen deduplication through the actual curator"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4502"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Confirm and reopen deduplication through the actual curator

## Description

Real host journeys never confirm deduplication, and unit coverage bypasses the confirmation/publication path.

## Acceptance Criteria

Verify: Use duplicate fixtures to review, confirm, reopen, and assert first survivor, residue and affected board reference without rewriting that reference.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A4: `tools/browser/tests/editor-tileset-curation.spec.ts:175–199`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4502
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `d8d6f3e20`, carried in PR #4473.

- The real curator deduplicates, reviews, confirms and reopens: `tools/browser/tests/editor-tileset-curation.spec.ts:257-280` (seed test) and `:439-500` (deduplication journey).
- First survivor, residue and an unchanged board reference are asserted after confirmation: `:266-270` (`tiles[2]` pixel `[23, 71, 199]`, residue `CUR`, three tiles) and `:490-500` on the placed-board fixture (residue `DED`, `tileMatrix [1]`, `lut[1]` still `curation-dedupe.tst3`, board bytes byte-identical); reopening at `:273-279` shows the deduplicated sheet.
- CI-gated: run [48398299277](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48398299277) at `2068fc808`, job `browser (editor-web)` 148650439820 success, log `editor-tileset-curation.spec.ts:439:1 › browser host reviews recovery and preserves references through deduplication (24.1s)`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4502 closed as completed the same day. No product code change was required.
