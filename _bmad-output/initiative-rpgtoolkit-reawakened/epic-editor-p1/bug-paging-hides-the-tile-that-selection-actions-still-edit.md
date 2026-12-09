---
id: 94
type: bug
title: "Paging hides the tile that selection actions still edit"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4453"
tracker_status: done
status: done
hitl: false
risk: high
---

# Paging hides the tile that selection actions still edit

## Description

Select tile 1 in a legacy set and page to tile 65. The model retains tile 1 as selected, but the inspector only searches the current page and now says “No tile selected”; Delete remains enabled and deletes the off-page tile 1. Keep the selected tile's identity and preview visible independently of paging, or clear the selection when it leaves the visible page and disable selection-dependent actions.

## Acceptance Criteria

Keep the selected identity visible independently of paging or clear off-page selection and disable selection-dependent actions.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4453
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx:232-234` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Selection and edit availability derive from the current page's visible selected tile: `packages/editor-ui/src/tileset-curation-panel.tsx:252-267`.
- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:388` — "paging away from a selection disables edits that require the hidden tile". `node --test packages/editor-ui/test/tileset-curation-panel.test.ts` -> 25 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4453 closed as completed the same day. No product code change was required.
