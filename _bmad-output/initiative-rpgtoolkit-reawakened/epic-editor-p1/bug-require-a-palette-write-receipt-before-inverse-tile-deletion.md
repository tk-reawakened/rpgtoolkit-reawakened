---
id: 116
type: bug
title: "Require a palette write receipt before inverse tile deletion"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4476"
tracker_status: done
status: done
hitl: false
risk: high
---

# Require a palette write receipt before inverse tile deletion

## Description

After an inverse palette write leaves intended bytes but reports failure, review remaining treats the byte match as an unchanged prerequisite and permits dependent deletion without a genuine write receipt.

## Acceptance Criteria

Verify: Carry the missing-receipt requirement into confirmation and require a successful palette write plus persisted receipt before deletion.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L3: `packages/editor-model/src/tileset-curation.ts:498–501`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4476
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, merged [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `8cc11e8e1` by commit `d8d6f3e204b54e718672246ebae939bd3f66eddd`, carried in PR #4473.

- `packages/editor-model/src/tileset-curation.ts:590-597` excludes every deletion prerequisite from `unchangedPrerequisites` unless the accepted review holds a durable write receipt for that path, so a byte match alone cannot authorize the dependent deletion.
- `node --test --test-name-pattern='remaining inverse recovery receipts matching palette bytes' packages/editor-model/test/tileset-curation.test.ts` -> 1 pass, 0 fail (701 ms).
- Negative control on a scratch worktree at `origin/main`: restoring the pre-fix `unchangedPrerequisites` filter fails the regression with `AssertionError: a matching palette buffer without a receipt still cannot authorize deletion` (the standalone tile is already `undefined`).
- Issue #4476 closed as completed on 2026-12-09; no further code change was required.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified on `8cc11e8e1` (2026-12-09).
