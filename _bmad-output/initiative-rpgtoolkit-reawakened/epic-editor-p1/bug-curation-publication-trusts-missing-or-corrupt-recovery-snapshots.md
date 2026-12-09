---
id: 97
type: bug
title: "Curation publication trusts missing or corrupt recovery snapshots"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4456"
tracker_status: done
status: done
hitl: false
risk: high
---

# Curation publication trusts missing or corrupt recovery snapshots

## Description

If a checkpoint's Before or After content object becomes missing or corrupt after capture but before publication, this code still approves the manifest by hashing the in-memory targets. It writes the project using those in-memory bytes, but a later Review restore fails when `preview` reads the missing or corrupt object. Check the actual stored content objects before the first target write, as generic checkpoint execution does.

## Acceptance Criteria

Verify every stored Before and After content object before the first target write; missing or corrupt objects must leave all targets untouched.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4456
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/checkpoint-groups.ts:1033-1042` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Every referenced Before and After snapshot is resolved before the first destructive operation: `packages/editor-model/src/checkpoint-groups.ts:962-964`.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:270` — "curation validates all durable Before and After snapshots before any target write". `node --test packages/editor-model/test/checkpoint-groups.test.ts` -> 57 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4456 closed as completed the same day. No product code change was required.
