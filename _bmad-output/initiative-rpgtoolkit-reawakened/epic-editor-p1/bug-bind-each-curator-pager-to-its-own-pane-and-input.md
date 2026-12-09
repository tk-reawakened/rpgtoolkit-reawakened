---
id: 135
type: bug
title: "Bind each curator pager to its own pane and input"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4495"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Bind each curator pager to its own pane and input

## Description

Editing A’s page start then pressing B’s Show page pages A, because both controls share the last pane/input state.

## Acceptance Criteria

Verify: Give each pane a pending start and its own registered paging action, with cross-pane interaction regression coverage.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S9: `packages/editor-ui/src/tileset-curation-panel.tsx:285`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4495
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, merged [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `99a5aada0` by commits `d8d6f3e20` (*fix(editor): harden curation recovery and receiving lifetimes*), `cef66a19f` (*fix(editor): close curation review and host recovery gaps*) and `bd5af1f2e` (*fix(editor): retain curation guards and unrelated drafts*), all carried in PR #4473.

- Each pane has its own pending start: `packages/editor-ui/src/tileset-curation-panel.tsx:170` (`pageStartLeft`, `pageStartRight`).
- Each pane's input writes only its own field: `tileset-curation-panel.tsx:324`.
- Each pane has its own registered paging command: `tilesetCuration.pageLeft` sends `{pane: "left", start: …pageStartLeft}` and `tilesetCuration.pageRight` sends `{pane: "right", start: …pageStartRight}` (`tileset-curation-panel.tsx:50-51`).
- The model-driven follow-up re-synchronizes only the pane whose actual page changed (`tileset-curation-panel.tsx:194-204`), so move, delete, Undo and Redo cannot overwrite the other pane's unsubmitted input.
- Regression tests: `packages/editor-ui/test/tileset-curation-panel.test.ts:410` (*each pane keeps its own pending page start and registered page action*, including both registered commands), `:441` (*choosing a smaller tileset resets only that pane's pending page input*), `:465` (*model-driven undo and final-page deletion synchronize the pane page input*).
- `node --test packages/editor-ui/test/tileset-curation-panel.test.ts` -> 25 pass, 0 fail (1.26 s).
- Negative control: pointing `tilesetCuration.pageRight` at `pageStartLeft` and writing the right pane's input into `pageStartLeft` makes the three pager tests fail (`actual: { action: 'page', pane: 'left', start: 33 }`, `expected: … start: 65`); restored, they pass.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada0` (2026-12-09) and issue #4495 closed as completed the same day. No product code change was required; this change documents the contract and binds the registered-command assertions.
