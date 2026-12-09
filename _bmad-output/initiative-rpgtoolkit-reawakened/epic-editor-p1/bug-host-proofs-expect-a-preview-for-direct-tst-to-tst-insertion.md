---
id: 80
type: bug
title: "Host proofs expect a preview for direct TST-to-TST insertion"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4439"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Host proofs expect a preview for direct TST-to-TST insertion

## Description

Both host proofs wait for an `Insertion preview` after inserting from CURATION_B into CURATION_A, which are both version-20 TSTs. The model stages TST-to-TST immediately; only TST-to-ISO and GPH import set `insertionLabels`. Both proofs stop at this wait before demonstrating publication or native coverage. Assert immediate draft insertion in the TST-to-TST case and retain the explicit preview assertions in the ISO and GPH cases.

## Acceptance Criteria

Choose the donor explicitly, verify immediate staged insertion pixels and undo/cancel, and reserve pre-insertion preview assertions for GPH and TST-to-ISO.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4439
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-proof.ts:94-98` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- The packaged proof selects the donor explicitly, inserts TST-to-TST, and asserts immediately staged pixels with undo/redo and source/donor byte checks, with no `Insertion preview` wait: `tools/editor-vscode-test/curation-proof.ts:174-192`. Explicit preview assertions remain for GPH/TST-to-ISO (`tools/browser/tests/editor-tileset-curation.spec.ts:330,383`).
- Lane: no workflow sets `TKR_VSCODE_CURATION_PROOF`, so this proof is not executed in CI; coverage tracked in #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4439 closed as completed the same day. No product code change was required.
