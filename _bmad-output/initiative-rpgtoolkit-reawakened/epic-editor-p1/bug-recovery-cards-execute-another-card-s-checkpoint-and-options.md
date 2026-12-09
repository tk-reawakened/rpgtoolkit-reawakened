---
id: 93
type: bug
title: "Recovery cards execute another card’s checkpoint and options"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4452"
tracker_status: done
status: done
hitl: false
risk: high
---

# Recovery cards execute another card’s checkpoint and options

## Description

With two recovery groups, select Remaining in the first card, then Inverse in the second, and click Review recovery on the first. Every button uses the same shared command context, so it reviews the second group; typing repair or adoption paths into another card also changes the group without updating the mode or clearing prior paths. Bind the group, mode and path inputs to the selected card, and confirm only the proposal produced for that card.

## Acceptance Criteria

Each card’s registered action must use that card’s group, mode, repair paths and adoption paths even after interacting with another card.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4452
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx:257-257` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Each recovery card gets only its own initial request and its own request dispatcher: `packages/editor-ui/src/tileset-curation-panel.tsx:354`.
- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:839` — "recovery cards keep their mode, repair paths and adoption paths independent". `node --test packages/editor-ui/test/tileset-curation-panel.test.ts` -> 25 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4452 closed as completed the same day. No product code change was required.
