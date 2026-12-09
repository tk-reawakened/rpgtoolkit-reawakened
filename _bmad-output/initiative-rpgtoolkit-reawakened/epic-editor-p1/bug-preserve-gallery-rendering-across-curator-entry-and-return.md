---
id: 132
type: bug
title: "Preserve gallery rendering across curator entry and return"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4492"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Preserve gallery rendering across curator entry and return

## Description

Gallery remount gets blank canvases because painting/scroll effects do not rerun; the new CommandScope also loses the autotile root ref.

## Acceptance Criteria

Verify: Keep gallery mounted while a focused curator is open, or explicitly repaint/restore on reattachment, and reconnect the autotile canvas root.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S6: `packages/editor-ui/src/tileset-browser.tsx:302–311`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4492
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed on `origin/main` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473, and proved by a regression test added on `test/4484-4491-4492-proofs`.

- The gallery is rendered inside a stable `<div ref={root} class="tkr-tileset-browser-gallery">` and the curator mounts in a `<dialog>` overlay instead of replacing the component's return value, so the painted canvases and the autotile root survive entry and return: `packages/editor-ui/src/tileset-browser.tsx:203-215`, `:417`, `:567-573`.
- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts` — "the browser gallery stays mounted and painted across curator entry and return (#4492)". It records the painted preview and autotile canvases, opens the curator, cancels, and asserts the same canvas elements remain connected and painted.
- Negative control: reinstating the pre-fix `if (curating && context.curationPort !== null) return <TilesetCurationPanel .../>` fails the test with `AssertionError: the gallery stays mounted while the curator is open`. Restored, `node --test packages/editor-ui/test/tileset-curation-panel.test.ts` passes 26/26 (1.3 s; the new test 69 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); the regression proof added on `test/4484-4491-4492-proofs` and issue #4492 closed as completed on 2026-12-09. No product code change was required.
