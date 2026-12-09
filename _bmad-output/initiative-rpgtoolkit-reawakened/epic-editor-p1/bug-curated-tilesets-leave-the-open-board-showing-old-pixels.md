---
id: 107
type: bug
title: "Curated tilesets leave the open board showing old pixels"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4466"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curated tilesets leave the open board showing old pixels

## Description

The real browser curation proof saved an insertion changing curation-a.tst2 from blue to green, but the already rendered reference board remained blue after leaving and reopening the curator. Saved bytes were correct. The prior proofs omitted this composed-board and artwork-return assertion, allowing the stale consumer to escape.

## Acceptance Criteria

In both actual hosts, warm a board reference before curation, publish an insertion changing its visible color, assert the new composed pixel, visit that exact tile in artwork, return to the same unchanged board, and assert its refreshed pixel. Keep a boundary reference too.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4466
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: tools/browser/tests/editor-tileset-curation.spec.ts:188; local browser run expected [31,177,83,255], received [23,71,199,255]; curation-reference.brd bytes unchanged.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Browser proof warms the board pixel (`tools/browser/tests/editor-tileset-curation.spec.ts:161`), asserts saved tile bytes (`:253`), the refreshed board pixel after reopen (`:286`), the artwork pixel (`:290-303`), the unchanged board's refreshed pixel after return (`:304-306`), and unchanged board bytes (`:307`).
- CI evidence: run [48394407636](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48394407636) on `main` at `99a5aada0`, job `browser (editor-web)` [148637143404](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48394407636/job/148637143404) -> success (2026-12-09T20:34:16Z). The spec is byte-identical between that SHA and `origin/main`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4466 closed as completed the same day. No product code change was required.
