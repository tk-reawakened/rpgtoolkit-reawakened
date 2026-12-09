---
id: 40
type: bug
title: "Use the chosen curation form and dragged tile inputs"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4399"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Use the chosen curation form and dragged tile inputs

## Description

Native transfers omit the named destination, independent text fields share one value, and drag reorder moves the previous selection rather than the dragged tile.

## Acceptance Criteria

Verify: Model-backed UI journeys check exact saved native identities and legacy tile order, including dragging a tile other than the prior selection and preserving independent form values.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4399
- Integration correction within #1730.
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.

## Verification

Already fixed on `main` by PR #4473 (merge `d543fb529c9861f6ba32784da50038bdc9e0f6b7`, 2026-12-08), which rewrote the curator. No product change was needed.

- Commands read the live state through the panel's context proxy: `packages/editor-ui/src/tileset-curation-panel.tsx:231-277` reads `fields.current` and `snapshotRef.current` each time a command's `enabled`/`run` is evaluated, instead of a value captured at mount.
- Independent text fields: `nativePath`, `insertDestination`, `gphWildcard` and `exportPath` are separate `fields.current` entries (`:170`); insert sends only `insertDestination` (`:68`), duplicate sends only `nativePath` (`:69`).
- Drag reorder uses the dragged tile: `dragMove` reads the live `drop` ({pane, index, position}) and selects that source before moving it (`:63-67`); `dragstart` records the dragged index (`:308`).
- Spec rule: `docs/spec/editor/tileset-curation.md#workspace-and-drafts` now states that each command reads the live form, drag and pane state when invoked.

Regression proofs, both failing with the live read replaced by a mount-time capture:

- `packages/editor-ui/test/tileset-curation-panel.test.ts` — *dragging a tile other than the prior selection moves the dragged tile* (selects tile 3, drags tile 1 to position 3, publishes `[20, 30, 10]`).
- `packages/editor-ui/test/tileset-curation-panel.test.ts` — *curation text fields stay independent and commands read their current values* (three independent fields; empty export path disables with a reason naming the field; wildcard typed after mount is used).

## Merge record

- Closed as completed on 2026-12-09 against PR #4473; this ledger PR binds the regression tests and the spec sentence.
