---
id: 147
type: bug
title: "Give curation a focused usable viewport instead of burying it under board controls"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4507"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Give curation a focused usable viewport instead of burying it under board controls

## Description

Actual wide screenshot buries the curator below the board form; compact screenshot shows only its heading/toolbar between Files and Inspector, with working sets out of view.

## Acceptance Criteria

Verify: Use a focused shared native-dialog workspace for the two-set utility, keeping the board/gallery mounted and inert behind it, guarded dismissal, available height, reachable stacked panes and inspector. Preserve context/return and use existing theme.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding V1: `/tmp/tkr-1730-browser-shots/tileset-curation-wide.png; tileset-curation-compact.png`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4507
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `d8d6f3e20`, carried in PR #4473.

- The curator is a focused modal native dialog over the still-mounted board/gallery, with guarded dismissal: `packages/editor-ui/src/tileset-browser.tsx:142` (`dialog.showModal()`) and `:567` (`<dialog class="tkr-curation-dialog" aria-label="Curate tilesets" onCancel={…preventDefault…click cancel…}>`); sizing and available height in `packages/editor-ui/src/tileset-curation.css:2-4,42`.
- CI-gated layout/navigation assertions: `tools/browser/tests/editor-tileset-curation.spec.ts:219-245` — at 1440×1000 the panes sit side by side; at 640×900 they stack, the panel has no horizontal overflow (`scrollWidth - clientWidth <= 1`), captions stay readable, and the thumbnail-column control is focusable and in viewport.
- CI-gated: run [48398299277](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48398299277) at `2068fc808`, job `browser (editor-web)` 148650439820 success, log `editor-tileset-curation.spec.ts:160:1 › browser host curates real legacy tilesets… (26.5s)`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4507 closed as completed the same day. No product code change was required.
