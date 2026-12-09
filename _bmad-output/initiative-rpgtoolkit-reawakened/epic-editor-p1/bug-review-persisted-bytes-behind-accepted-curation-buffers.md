---
id: 44
type: bug
title: "Review persisted bytes behind accepted curation buffers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4403"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Review persisted bytes behind accepted curation buffers

## Description

After failed Save, review compares the accepted buffer with itself instead of the persisted tile order and does not distinguish partial disk bytes from valid intervening saved work.

## Acceptance Criteria

Fresh review shows the persisted before-version as a replacement and requires fresh index consent. Ordinary Save stays blocked. Explicit repair can save the reviewed proposal over damaged persisted bytes without a separate Keep Local conflict operation; valid later saved content is refused and preserved even when repair is requested.

The new recovery checkpoint stores exactly the reviewed persisted Before bytes, while receiving authority separately checks the accepted open buffer. Explicit repair accepts a decodable file with an invalid extension/version/detail tuple as malformed input, not valid intervening work; unrelated malformed documents still block publication.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4403
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
- `packages/editor-model/test/tileset-curation.test.ts`: original, partial and later persisted-byte recovery cases.
- `packages/editor-model/test/checkpoint-groups.test.ts`: persisted checkpoint Before remains distinct from the reviewed accepted buffer.
- `packages/editor-model/test/tileset-curation-recovery.test.ts`: explicit repair of a decodable invalid extension/version/detail tuple.

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Curation capture uses the reviewed persisted `checkpointBefore` bytes and verifies they still match, rather than comparing the accepted buffer with itself: `packages/editor-model/src/checkpoint-groups.ts:653-655`.
- The durable recovery contents are checked for every row before any target can be changed: `packages/editor-model/src/checkpoint-groups.ts:1077-1079`.
- Publication passes the reviewed persisted bytes as `reviewedDisk`, keeping receiving authority separate from the accepted open buffer: `packages/editor-model/src/checkpoint-groups.ts:1178`.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:502` — "curation Before records bounded persisted bytes separately from the reviewed open buffer". `node --test packages/editor-model/test/checkpoint-groups.test.ts` -> 57 pass, 0 fail (557.4 ms); the single-test name-pattern run -> 1 pass, 0 fail (606.5 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4403 closed as completed the same day. No product code change was required.
