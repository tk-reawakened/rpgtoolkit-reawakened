---
title: 'Sheet-first drawing and reusable region brushes'
type: feature
ticket: 23
status: in-review
baseline_revision: 28db4d0478de1ae6586811ef1cf30d9163f8b768
route: full
route_source: auto
risk: high
review: quick
review_source: pinned
slice_review_base: 1828b8c51837f7097687cb1acd838bb6966f09fd
---

<frozen-after-approval reason="human-owned intent">

## Intent

**Problem:** Artists edit one tile at a time, so drawing a roof across tile edges and using it in several boards breaks up the work.

**Approach:** Give artists a sheet they can open independently of a board. Keep the canvas central, a compact overview alongside it, and a contextual inspector. Make **Use as brush** distinct from opening or editing artwork, following the [Connected Editor mock](../../../docs/design/connected-editor/README.md#boards-and-artwork).

## Boundaries & Constraints

**Always:** One accepted cross-cell stroke is one Undo. Keep numeric/keyboard routes for selection and edits; zoom, grid and neighbour preview never dirty the source. Reuse 13.3 drawing, transforms and effects, and 12.8 stamp composition. Board placements reference tile identities, not copies of pixels. Growth does not renumber slots or recycle region IDs. Moving a selection and moving a named region are distinct explicit operations.

**Never:** No new file format, local-variant relinking (13.24), or full 30.3 navigation. Never overwrite or misreport a new managed PNG save. Native editing remains in scope; only its new-payload publication and corresponding durable reopen proof follow [Epic 15 / #3858](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3858). Keep supported save/reopen evidence; a native preview is not a saved result.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| Cross-cell stroke | Pointer crosses a grid seam | Exact continuous pixels, one Undo restores both cells | Escape before acceptance writes nothing |
| Region edits | Select a rectangle or explicit multi-cell selection | Move, copy and transform only the stated scope; stable IDs remain intact | Refuse unrepresentable results without changing accepted pixels |
| Growth | Existing named region and tile references | Added space without renumbering or silently changing the named crop | Refuse unsupported bounds without partial edit |
| Native save refusal | New payload needed on unsupported host | Dirty artwork retained, old manifest unchanged, no success receipt | Report the unsupported publication path |

</frozen-after-approval>

## Code Map

- `packages/editor-model/src/tileset-art-tools.ts` and `tileset-art-document.ts`: reuse pixel operations and revision checks; add an atomic sheet edit before splitting accepted pixels back to stable slots. `artwork-source-document.ts` currently applies record properties; use the existing [native source](../../../docs/spec/formats/native-artwork-source.md#stamp-path-identity-and-records) identity and composition contract for native edits.
- `packages/editor-model/src/tile-bitmap-document.ts` and `board-tools.ts`: existing `.tbm` layout, `stampFromBitmap`, `stampCells`; use references rather than introducing a new board brush encoder.
- `packages/editor-ui/src/tileset-art-view.tsx` and `tileset-browser.tsx`: shared command registration and artwork/browser surfaces; keep Save, focus and host I/O on existing seams.

## Tasks & Acceptance

- [ ] Model selection and pixel operations, growth, gesture history and named-region anchoring; test independent pixels, stable IDs, bounds, refusal and undo.
- [ ] Mount the sheet within shared editor UI. Wire registered actions for selection, editing, zoom, grid, preview and brush creation. Preserve Tile focus and tab lifecycle.
- [ ] Persist a supported legacy sheet using `.tbm` for layout/reference identity and `.tst` for pixel slots; reuse existing destination safeguards and preserve source references. Exercise supported native geometry/record save and reopen without pretending edited new payloads persisted.
- [ ] Given a new roof spanning cells, save/reopen the supported sheet, grow it, and apply its brush on two boards. Prove exact saved bytes and runner pixels, unchanged original references, and no copied artwork in placements. Verify supported hosts and native refusal separately.

## Implementation Notes

- Legacy sheet growth validates both saved baselines, writes append-only `.tst` slots before the referencing `.tbm`, and reports partial writes per file. An ordered [D4/D12 checkpoint](../../../docs/adr/0022-shared-editor-authoring-contracts.md#d12--history-and-checkpoint-groups) restores the bitmap while retaining allocated tileset slots that other assets may already use. Retry rechecks saved prerequisites after confirmation. History without a successful file-creation receipt does not delete the new file.
- Owner decision (2026-12-02): History keeps saved `.tst` slots even if the older version was shorter. Restore compatible earlier pixels and preserve later slots, with a per-file report; restoring sheet growth only restores the layout. [#3905](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3905)
- Existing legacy board placements keep the tile references emitted by the stamp provider. They resolve updated pixels from their original slots, not from a screenshot; reshaping a `.tbm` does not remap already-placed board cells.
- A named legacy region brush saves a new `.tbm` using just the selected `.tstN` references and cell tints, with a separate file identity. Refuse stale selected references and existing filenames. This gives the brush a durable identity without using the source rectangle's current coordinates as its name.
- The Chromium journey in `tools/browser/tests/editor-artwork.spec.ts` covers opening a sheet through the layout chooser, zoom and grid without edits, cross-cell paint and one undo/redo, exact source bytes after reopen, selected-region mirror and overlapping move, a named brush drawn on two boards, and original board references and runner pixels after growth. In the growth focused tests, reversing both target writes fails the order/partial-save assertions; removing the saved-baseline guard makes a dirty tileset get accepted instead of being refused.
- The packaged VS Code Web journey in `tools/editor-vscode-test/art-proof.ts` covers native Undo for a cross-cell stroke, exact saved TST bytes, in-place growth, and closed-file **Project recovery** that restores the earlier bitmap without shrinking the tileset. A stale native Undo entry may still trigger a workbench save prompt even though the editor model and disk are unchanged ([#3899](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3899)).
- Native `.tkrart` has a separate text authority and currently exposes scalar source edits only. This legacy slice does not claim editor-owned native pixel drafts, named native region placement, or new-payload save/refusal on an edited native draft. Keep #2322 open; preserve the distinct #3742 and #3858 host constraints.

- The retained native manifest-only crop editor edits one existing `(frame ID, region ID)` rectangle in place. Apply checks the previously displayed geometry, validates positive in-canvas bounds, preserves YAML outside the four coordinates, and participates in the existing undo/save/reopen lifecycle. It does not edit pixels, create native payloads, publish PNGs, add native placements, or change VS Code document authority.

### Native region-map slice

- Keep the native geometry workflow visual without crossing the owner's deferred pixel-authoring boundary. The central **Region map** shows authored frame rectangles, not rendered artwork; say so visibly. Match the Connected Editor's compact overview, dominant central surface and adjacent inspector using the shared theme tokens. No painted placeholder, new payload, new placement, filesystem read or alternate document authority.
- Add `packages/editor-ui/src/artwork-region-map.tsx` and `artwork-source.css`. The component receives `artwork: ArtworkSourceSnapshot["artwork"]` and `onInspect: (frameId: string, regionId: string) => void`. Keep selected IDs and whole-canvas/focused-region mode local. Use native SVG coordinates and semantic keyboard-accessible controls, not inline styles, canvas-html or a new layout library. Register frame selection, region selection, focus/whole-canvas and inspect actions. A compact overview shows the selected rectangle against the entire canvas.
- In `artwork-source-view.tsx`, put the existing record/crop controls in the adjacent source inspector, preserving every draft and existing Apply/Discard/save gate. Mark each crop fieldset with its frame/region IDs. The map's **Edit selected crop** command focuses its existing X input; it does not apply a change. Import the new shared stylesheet from `tileset-browser.css` and include it in the browser static/offline-shell lists, VS Code host build and packaged extension asset list.
- Given multiple frames with different geometry for the same region ID, selecting either frame/region must show its exact rectangle and matching overview without changing source bytes or history. Whole-canvas/focused-region mode changes only the viewport. Keyboard selection must work as well as pointer selection; overlapping rectangles remain selectable through the named-region list.
- Given a crop edit accepted in the inspector or undone externally, the map and overview must show the accepted geometry, not unapplied input text. Switching frames must retain any unapplied fields. When a selected frame/region disappears, select a remaining valid record or explicitly show an empty frame; never show stale geometry.
- Add `artwork-region-map.test.ts`, retain the existing crop-draft tests, and extend `tools/browser/tests/editor-artwork.spec.ts` and `tools/editor-vscode-test/native-artwork-source-proof.ts` with these boundaries. Verify a narrow editor pane, inspect the actual UI alongside the mock, and exercise save/reopen with map selection in real Chromium and packaged VS Code. Keep #2322 in progress after this slice.
- The frame-switch edge test exposed #3938: a changed command set reached its new controls before `useEditorCommands` installed the new IDs. Construct the replacement registry during render when the set changes, retaining latest-context binding and the existing enabled-state update for stable sets. Verify the scope and workbench adapter consumers as well as the map.

## Plan Change Log

## Review Triage Log

## Verification

- Focused editor-model tests, browser-test typecheck, real Chromium and VS Code Web sheet journeys, and the shared runner harness with saved assets. Inspect the actual UI beside the Connected Editor mock. Use protected CI and independent exact-head review before merge.
