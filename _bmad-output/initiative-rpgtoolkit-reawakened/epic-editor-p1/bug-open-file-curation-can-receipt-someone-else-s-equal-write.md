---
id: 104
type: bug
title: "Open-file curation can receipt someone else’s equal write"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4463"
tracker_status: done
status: done
hitl: false
risk: high
---

# Open-file curation can receipt someone else’s equal write

## Description

The curation path treats `open.save()` success as a successful reviewed write without checking whether its single-use storage authority was consumed. If another editor writes the proposed bytes after acceptance but before the binary document's save reads disk, that save recognizes the equal external version and returns success without calling `storage.writeProject`. Curation then retires Undo and persists `written` even though its receiving validator and write never ran. Require the reviewed write itself for curation saves; byte equality must not substitute for it.

## Acceptance Criteria

Require consumption of the reviewed receiving storage authority before recording a written receipt or retiring saved Undo; equal external bytes alone are not ownership.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4463
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/workspace.ts:573-583` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- The reviewed save path settles the open document and re-checks it before accepting bytes: `packages/editor-model/src/workspace.ts:565-572`.
- Covering test: `packages/editor-model/test/document-history.test.ts:900` — "curation does not receipt external equal bytes that arrive before the reviewed target write". `node --test packages/editor-model/test/document-history.test.ts` -> 61 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4463 closed as completed the same day. No product code change was required.
