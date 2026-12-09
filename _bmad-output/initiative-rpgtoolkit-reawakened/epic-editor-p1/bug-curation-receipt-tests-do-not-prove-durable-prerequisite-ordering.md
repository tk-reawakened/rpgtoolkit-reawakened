---
id: 76
type: bug
title: "Curation receipt tests do not prove durable prerequisite ordering"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4435"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curation receipt tests do not prove durable prerequisite ordering

## Description

The test records every progress append as receipt without checking path or status. A writing record can satisfy it even if the palette written receipt is delayed until after dependent deletion.

## Acceptance Criteria

Decode durable progress at deletion time and require the palette’s exact written receipt; failed receipt persistence must prevent deletion.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4435
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R34 is within its existing acceptance scope.
- Review evidence: `test/checkpoint-groups.test.ts:136–175` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Receipt recording writes the palette receipt before dependent deletion and keeps partial failures honest: `packages/editor-model/src/checkpoint-groups.ts:505-535` records dependent progress and refuses to claim success for a prerequisite that did not persist.
- Covering tests: `packages/editor-model/test/checkpoint-groups.test.ts:309` — "curation records the palette receipt before dependent deletion and keeps partial failures honest"; `:366` — "dependent deletion is blocked when the prerequisite WRITTEN receipt cannot persist". `node --test packages/editor-model/test/checkpoint-groups.test.ts` -> 57 pass, 0 fail (1075.5 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4435 closed as completed the same day. No product code change was required.
