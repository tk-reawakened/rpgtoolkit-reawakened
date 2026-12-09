---
id: 69
type: bug
title: "Curation impact omits generated animation filename consumers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4428"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curation impact omits generated animation filename consumers

## Description

The output lookup indexes generated TST files but not the stable TAN paths emitted for animated native tiles. Direct board TAN references disappear from review and recovery checks.

## Acceptance Criteria

Use the real slot planner’s animation naming, report a direct generated TAN consumer, and protect its frame allocations during inverse.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4428
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R26 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:232–239` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Impact analysis inventories generated animation paths and their board owners: `packages/editor-model/src/tileset-curation-impact.ts:327-350` (`generatedAnimationByPath`, `derivedTanPaths`, `generatedOutputToOwner`).
- Covering test: `packages/editor-model/test/tileset-curation-impact.test.ts:168` — "discloses board consumers of planner-named generated animation frames". Whole file 9 pass, 0 fail (672.9 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4428 closed as completed the same day. No product code change was required.
