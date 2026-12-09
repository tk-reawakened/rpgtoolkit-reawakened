---
id: 89
type: bug
title: "Normally opened custom documents bypass host save and settlement"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4448"
tracker_status: done
status: done
hitl: false
risk: high
---

# Normally opened custom documents bypass host save and settlement

## Description

Open a saved TST in the VS Code custom editor and curate it from another tab. Only the backup-open branch now registers the `GameDocument` in `hostDocuments`; the canonical workspace treats a normally opened model as lacking host views, skips `settleViews`, and falls back to `model.save` instead of notifying and saving through the workbench. That bypasses authoritative webview edits and the workbench save/Undo lifecycle. Restore the registration in the ordinary open branch.

## Acceptance Criteria

Register ordinary-open documents with their real host callbacks and verify curation settles authoritative views and saves through the workbench.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4448
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/custom-editor.ts:1100-1106` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- A normally opened document with recovered pending work hands the host a post-open settlement: `packages/host-vscode/src/custom-editor.ts:1691-1692`.
- Covering test: `packages/host-vscode/test/history-lifecycle.test.ts:893` — "registered workbench curation retains a newer native edit while saving reviewed bytes". `node --test packages/host-vscode/test/history-lifecycle.test.ts` -> 70 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4448 closed as completed the same day. No product code change was required.
