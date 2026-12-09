---
id: 71
type: bug
title: "Palette reorder concatenates block YAML records at end of file"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4430"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Palette reorder concatenates block YAML records at end of file

## Description

Moving the final block record without a trailing newline moves its missing separator too, joining it to the next record and rejecting a valid edit.

## Acceptance Criteria

Reorder EOF block sequences with and without final newline while preserving comments and valid YAML.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4430
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R28 is within its existing acceptance scope.
- Review evidence: `../native-data/src/tileset-edit.ts:63–74` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- A block YAML record ends at its own terminator rather than the next record's start, so a reorder cannot concatenate records at end of file: `packages/native-data/src/tileset-edit.ts:63-74` (`recordTerminator`, `itemLineEnd`).
- Covering test: `packages/native-data/test/tileset-edit.test.ts:124` — "block palette reorder preserves destination terminators and the no-final-newline convention". `node --test packages/native-data/test/tileset-edit.test.ts` -> 13 pass, 0 fail (1747.1 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4430 closed as completed the same day. No product code change was required.
