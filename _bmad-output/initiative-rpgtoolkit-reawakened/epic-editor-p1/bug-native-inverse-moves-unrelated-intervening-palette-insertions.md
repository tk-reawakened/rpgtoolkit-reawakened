---
id: 67
type: bug
title: "Native inverse moves unrelated intervening palette insertions"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4426"
tracker_status: done
status: done
hitl: false
risk: high
---

# Native inverse moves unrelated intervening palette insertions

## Description

The inverse appends every newly added member after recorded members, turning [A,New,B,Copy] into [A,B,New].

## Acceptance Criteria

Remove the recorded copy while preserving New’s position, or refuse when the inverse cannot preserve unrelated edits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4426
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R24 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:291–300` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The inverse refuses when the live members no longer match the recorded applied sequence, so an intervening insertion is preserved rather than moved: `packages/editor-model/src/tileset-curation-recovery.ts:352`.
- It also refuses unless every historical member still has a position, so unrelated member positions cannot be rewritten: `packages/editor-model/src/tileset-curation-recovery.ts:359`.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:392` — "native inverse preserves interleaved members and retains a modified copied-tile dependency". `node --test packages/editor-model/test/tileset-curation-recovery.test.ts` -> 24 pass, 0 fail (511.2 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4426 closed as completed the same day. No product code change was required.
