---
id: 124
type: bug
title: "Keep standalone YAML sequence dashes with native members"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4484"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Keep standalone YAML sequence dashes with native members

## Description

A bare dash followed by an indented tile mapping is not included in the member span, so reordering it with a flow member produces malformed YAML.

## Acceptance Criteria

Verify: Use the sequence-item token, preserve correct indentation for moves/inserts, and test mixed bare-dash and inline mappings.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F5: `packages/native-data/src/tileset-edit.ts:45–48`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4484
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed on `origin/main` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473, and proved by a regression test added on `test/4484-4491-4492-proofs`.

- `sequenceItemSpan` starts a block-sequence member at its `seq-item-ind` dash token, so a standalone-dash record's dash, attached comment and anchor move with the record: `packages/native-data/src/tileset-edit.ts:54-65`.
- Covering test: `packages/native-data/test/tileset-edit.test.ts` — "reordering keeps a standalone-dash record's dash, anchor and comments with that record". It reorders a mixed block sequence (bare dash with attached comment and indented mapping, an anchored inline flow mapping with a trailing comment, and a plain block mapping) and asserts the exact emitted source.
- Negative control: restoring the pre-fix `itemLineStart(text, item.range[0])` span start fails the test with `YAML error: Map keys must be unique at line 8, column 5`. Restored, `node --test packages/native-data/test/tileset-edit.test.ts` passes 14/14 (1.1 s; the new test 1.6 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); the regression proof added on `test/4484-4491-4492-proofs` and issue #4484 closed as completed on 2026-12-09. No product code change was required.
