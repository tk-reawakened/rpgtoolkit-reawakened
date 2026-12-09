---
id: 125
type: bug
title: "Preserve slot comments when retiring animated cels"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4485"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Preserve slot comments when retiring animated cels

## Description

Removing a cel pair from a flow allocation row deletes the surviving slot comment between tile and cel.

## Acceptance Criteria

Verify: Locate the real comma with comment-aware parsing and remove separators/pairs without removing surviving comments.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F6: `packages/native-data/src/tileset-edit.ts:183–189`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4485
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Separators are found with comment-aware scanning: `packages/native-data/src/tileset-edit.ts:112-122`; retiring a cel pair removes only its separator and retains a surviving slot comment: `:189-239`.
- Covering tests: `packages/native-data/test/tileset-edit.test.ts:100,255`. `node --test packages/native-data/test/tileset-edit.test.ts` -> 13 pass, 0 fail (1106.6 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4485 closed as completed the same day. No product code change was required.
