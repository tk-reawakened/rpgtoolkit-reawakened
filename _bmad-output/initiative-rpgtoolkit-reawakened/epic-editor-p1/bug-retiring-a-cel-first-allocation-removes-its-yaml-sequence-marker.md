---
id: 72
type: bug
title: "Retiring a cel-first allocation removes its YAML sequence marker"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4431"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Retiring a cel-first allocation removes its YAML sequence marker

## Description

Deleting a leading - cel: field also deletes the sequence dash, leaving slot and reserved fields outside a valid sequence item.

## Acceptance Criteria

Retire cel-first block rows with comments and retain a valid reserved allocation at the same slot.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4431
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R29 is within its existing acceptance scope.
- Review evidence: `../native-data/src/tileset-edit.ts:180–186` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The line ending and the edited range come from the source text, so retiring a cel-first allocation keeps the sequence marker and its comments: `packages/native-data/src/tileset-edit.ts:180-186` (`lineEnding`, `rangeOf`).
- Covering test: `packages/native-data/test/tileset-edit.test.ts:141` — "retiring a cel-first animated allocation keeps its sequence marker and source comments". Whole file 13 pass, 0 fail (1747.1 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4431 closed as completed the same day. No product code change was required.
