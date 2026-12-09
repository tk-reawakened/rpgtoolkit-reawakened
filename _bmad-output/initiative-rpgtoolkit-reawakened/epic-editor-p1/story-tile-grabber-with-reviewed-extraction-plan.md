---
title: "Tile grabber with reviewed extraction"
type: feature
ticket: 4
created: 2026-12-01
status: done
baseline_revision: 28db4d0478de1ae6586811ef1cf30d9163f8b768
route: full
route_source: auto
risk: medium
review_loop_iteration: 0
lenses_ran: ["quick"]
review: 'quick'
review_source: 'pinned'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

Import a source image into a legacy tileset in one reviewed batch. Authors can align awkward sheets, inspect exactly what will be extracted, and save only after confirming the destination and affected slots.

## Boundaries & Constraints

Use T-37, `docs/spec/formats/tiles.md`, ADRs 0022 and 0031, and the existing project host boundary. Never consult legacy source or change the input image. Preserve existing destination storage, untouched slots, and applicable residue. Do not touch #2322's sheet/region model or views. Give entry 29 a reusable extraction service, not a second wizard.

## I/O & Edge-Case Matrix

| Given | When | Then |
|---|---|---|
| An odd-spacing sheet | Set width, height, X/Y origin, four margins and X/Y gaps; right-click to reanchor or edit fields; drag or select via keyboard | Preview and both selection-only and whole-image batches agree in stable row-major order; gap pixels are never read. Colors for grid and selection are independently configurable. |
| A standard, ISO, or legacy-small preset | Extract and reload | Matching source cells retain exact represented pixels: 32×32 `.tst`, 64×32 masked `.iso`, or stored 16×16 `.tst` doubled by the runner. |
| A keyed or alpha source with blank and partial cells | Pick a key; inspect conversion, pad/skip, and skip-blank settings | Review shows affected pixels and separate skip counts. Unrepresentable opaque legacy key collisions are refused. |
| A reviewed batch | Cancel, change input after review, encounter a read/write refusal, or encounter a stale destination | No writes on cancel or preflight refusal; retain source, inputs and review context as applicable; report any write outcome truthfully. |

</frozen-after-approval>

## Design Decisions

Owner approved these product rules on 2026-12-01:

- Mismatched source cells require explicit nearest-neighbor fit opt-in. Per axis, output coordinate `d` samples `floor(d × sourceSize / outputSize)`; exact-size extraction remains the default.
- ISO source layout uses the same rectangular pitch as standard extraction, the exact format diamond mask, and an optional positive vertical half-cell offset. No alternating-row stagger is inferred.
- Partial cells pad with transparent pixels by default; skip-partial and skip-blank are explicit options.
- Alpha is preserved only when representable by the destination. Refuse unrepresentable partial alpha rather than silently thresholding.
- RGB-key mode makes only an exact match to the selected RGB transparent. Never modify source pixels outside extraction.

## Code Map

- `packages/editor-model/src/tileset-art-import.ts`: existing image decoder; add reusable pixel extraction in `tile-grabber.ts`.
- `packages/editor-ui/src/tileset-art-view.tsx`: reuse host image picker and add a separate Tile Grabber entry/panel; leave single-crop import unchanged.
- `packages/editor-model/src/tileset-art-destination.ts`: current service is single-slot regular `.tst` only. Coordinate shared changes first; extend the authority to preflight and write one batch with checkpoint/locking, not repeated single-slot writes.
- `packages/host-web/src/index.ts` and `packages/host-vscode/src/custom-editor.ts`: existing service injection. Check VS Code request validation and transport before wiring batch requests; don't invent a host adapter.

## Tasks & Acceptance

- [x] `docs/editor-features.md` — record owner-approved new extraction rules before implementation, as required by G7.
- [x] `packages/editor-model/src/tile-grabber.ts` and `packages/editor-model/test/tile-grabber.test.ts` — share source grid and rendered cell data, prove exact pixels and matrix edges.
- [x] `packages/editor-ui/src/tile-grabber-panel.tsx` and `packages/editor-ui/src/tileset-art-view.tsx` — integrate grid preview, accessible and pointer selection, key picking and explicit reviewed save.
- [x] `packages/editor-model/src/tileset-art-destination.ts`, existing host service injection, and `packages/editor-model/test/tileset-art-destination.test.ts` — preserve single-slot behavior; preflight batch representability, aliases, revisions, capacity and conflict; review append or explicit overwrite before one committed write.
- [x] `packages/editor-ui/test/tile-grabber-panel.test.ts` and `packages/editor-ui/test/tileset-art-view.test.ts` — prove review and cancellation. Exercise the real host UI separately with generated images and known destination tiles.
- [x] Real browser and runner proof use actual Tile Grabber saved TST, ISO, and legacy-16 bytes; cancellation leaves the source unchanged.
Given a successful confirmed import, reopening the saved tileset shows the reviewed pixels and normal runner loading renders those pixels in all three modes. Given cancellation or failed confirmation, reopening shows the original destination and source unchanged.

## Implementation Notes
Focused verification passed on the candidate worktree:

- `pnpm exec tsc -b packages/editor-model packages/editor-ui`
- `pnpm --filter @tk-reawakened/host-web typecheck:tests`
- `pnpm --filter @tk-reawakened/runner-harness typecheck:tests`
- `node --test packages/editor-model/test/tile-grabber.test.ts packages/editor-model/test/tileset-art-destination.test.ts packages/editor-ui/test/tile-grabber-panel.test.ts packages/editor-ui/test/tileset-art-view.test.ts packages/runner-harness/test/tile-grabber-runner.test.ts` — 67/67 passed, including selected-only extraction lookup, retained selection after grid shrink, duplicate-palette-byte preservation, fractional canvas coordinates, preset fit reset, clamped keyboard navigation, selected-editor-tile independence, and one-copy destination preparation regressions.
- `pnpm exec playwright test tools/browser/tests/editor-artwork.spec.ts --grep='actual browser aligns an odd sheet|actual browser saves ISO and legacy-16 tiles' --workers=1` — 2/2 passed. The browser writes each format, then its exact saved bytes are reopened and consumed by `runTracerScene`; the standard keyed pixel remains transparent, ISO uses its saved diamond, and all four runner pixels for the selected 16×16 sample match.

## Plan Change Log

## Review Triage Log
| Quick finding | Disposition and evidence |
|---|---|
| Partial source cells were classified only from sampled coordinates; `skip` could still refuse partial alpha. | **Fixed:** classify source-cell bounds before sampling and skip whole partial cells first; model tests cover fit-truncated and partial-alpha skipped cells. |
| RGB-key pixels were rejected for partial alpha before matching the key. | **Fixed:** exact key matches become transparent before alpha representability checks; model test covers keyed partial alpha. |
| Batch review did not preflight destination dimensions or representability. | **Fixed:** review prepares the selected slots against the destination model; tests cover mismatched TST size, slot gaps/capacity, key collisions, and ISO representability. |
| Review token comparison ignored selected slots. | **Fixed:** batch identity compares slot and ordered pixels; destination tests verify changed slots invalidate the review. |
| An identical batch could be reported as a successful save without a write. | **Fixed:** return a no-change refusal and show a distinct status, never a saved receipt; service and inspector tests cover it. |
| Invalid extreme origins could create an unbounded overlay loop. | **Fixed:** draw no grid unless extraction validation succeeds; panel test covers a huge invalid origin. |
| ISO preview overlay was hard-coded to output dimensions for fitted source cells. | **Fixed:** draw the diamond over the configured source-cell rectangle while extraction retains the exact 64×32 output mask. |
| RGB-key mode lacked pixel sampling. | **Fixed:** add a source-pixel picker; panel and real-browser tests sample an exact RGB gap pixel. |
| Keyboard active-cell state was not exposed to assistive technology. | **Fixed:** expose active row/column and selection state through the grid label and live status. |
| New grabber actions used raw buttons instead of the editor command registry. | **Fixed:** register selection, key-pick, review and cancel as editor commands with `CommandButton`. |
| Entering destination review unmounted the draft and offered no return path. | **Fixed:** retain the panel mounted while hidden and add a command-backed Back action; this implements the approved requirement to retain extraction inputs/review context on refusal, and tests cover refusal/back. |
| Oversized batches could reach the bridge and strand a request. | **Fixed:** cap bridge batches at 32,767 and prevent out-of-range consecutive slots before request; inspector test verifies over-capacity rejection. |
| Batch inspector tests lacked imported request/review/service types. | **Fixed:** add the required type imports; focused test suite passes. |
| Existing view test dispatcher failed to narrow the batch request union. | **Fixed:** reject unexpected batch actions before accessing the single-save request; focused test suite passes. |
| UI proof did not exercise odd spacing, moved origin or cancellation. | **Fixed:** real-browser test uses a generated 70×32 image with origin, margins and gap, previews a selected cell, cancels once and confirms the source is unchanged. |
| Runner proof constructed test tilesets directly rather than consuming Tile Grabber output. | **Fixed:** real-browser test reads the bytes actually saved by Tile Grabber and passes them to `runTracerScene`, then checks the rendered pixel. |
| G7 required the contract docs before implementation. | **Fixed:** docs-only commit `0136a966de2b900c0712a386f5d1b24ef8c6fd4a` landed before the implementation commit. |
| A failed whole-sheet extraction disabled selection and key recovery; oversized grids could materialize unbounded batches. | **Fixed:** derive the UI grid independently from extraction success, cap bulk work at 32,767 cells, allow bounded selections, and keep large grids inexpensive to draw; model and panel tests cover recovery and 512×512 selection. |
| Save-batch could use mutable caller arrays after an asynchronous external-source check. | **Fixed:** materialize all data from the immutable host-issued review snapshot after awaits; a destination regression mutates caller items during validation and verifies original saved pixels. |
| Reopening destination review after the source document revision advanced retained an obsolete preview revision. | **Fixed:** refresh revision at extraction review and Back; the view test changes source pixels while the draft and destination review are open, returns, and verifies the refreshed revision is used. |
| RGB key sampling used the bordered canvas rectangle and could shift source coordinates. | **Fixed:** map through the rendered canvas content box; panel test places a border and scaled 1024px source to distinguish the correct pixel. |
| Escape during RGB-key picking could bubble out and close the draft; key mode could be enabled before a sample. | **Fixed:** Escape cancels only the picker, and key mode activates only after a sampled pixel; panel test covers both. |
| Runner proof did not use the saved ISO or legacy-16 destination bytes. | **Fixed:** real-browser test saves both formats, reads their actual bytes, and passes them to `runTracerScene`; asserts the ISO interior/exterior and all four pixels of a distinct legacy-16 sample. |
| Browser proof keyed only a gap pixel and did not verify returning from destination review. | **Fixed:** a keyed magenta source pixel lies inside the saved standard tile; the browser returns from destination review and verifies origin, margins, gap, selection, key and preview persist. |
| The batch request union added new shared-service variants. | **Scanned:** additive review-batch/save-batch variants leave the single-slot shapes intact; typed references are the model, UI, host-web service factory, and VS Code generic bridge validator. The repository literal scan and recorded-artifact sweep found no serialized TileDestinationRequest payload/replay fixture to update; the web host typecheck passes. |
| Batch destination preparation copied the existing slot array once per imported tile. | **Fixed:** prepare the mutable destination slot array once, then install each encoded replacement into it; model regression asserts one full slot-array copy for a multi-item batch. |
| Changing the selected editor tile incorrectly staled an independent Tile Grabber draft. | **Fixed:** grabber and batch-destination previews depend on the source document revision, not the unrelated current editor tile; real-view test switches tiles while the draft is open and confirms extraction remains available. |
| Pointer sampling derived content geometry from rounded integer DOM metrics. | **Fixed:** calculate fractional CSS content size, borders and rendered scale from computed style and the bounding box; panel tests cover fractional dimensions plus the integer-border case. |
| A one-cell selection still scanned every grid coordinate. | **Fixed:** validate selected coordinates, sort their linear indexes into row-major order and process only selected cells; a 512×512 model test asserts zero full-grid `Set.has` lookups. |
| Switching to a mode preset retained nearest-neighbor fit from custom dimensions. | **Fixed:** mode presets clear fit when restoring exact dimensions; panel test verifies the isometric preset becomes valid with fit disabled. |
| Arrow navigation after grid shrink moved from the stale off-grid cursor. | **Fixed:** navigate from the currently clamped visible active cell; panel regression shrinks an eight-column grid and verifies Space toggles the visible cell. |
| Shrinking the grid rejected retained selected cells outside its new bounds. | **Fixed:** validate selected coordinate syntax but process only cells currently in-grid; panel and model regressions confirm remaining selected cells can still be reviewed after geometry changes. |
| Re-encoding a visually unchanged indexed TST tile changed duplicate palette indices and caused an unnecessary write. | **Fixed:** retain existing raw pixel bytes wherever reviewed RGBA is visually identical, while encoding only changed pixels; destination test verifies a duplicate-index no-op and a one-pixel edit preserving neighboring indices. |


## Verification

- Run focused model/UI tests: exact bytes, stale review, incoming transparency, representability, destination version/detail and untouched slots.
- Real editor UI: open a writable project, select a source, move the grid, verify selected and whole-image previews, cancel, then save a reviewed batch and reopen from disk.
- Runner: load the saved files through normal assets; compare non-extreme opaque pixels and transparency, the ISO mask, and all four pixels of a doubled 16×16 sample. Record evidence and exact PR head for independent review and CI.

## Merge record

Merged in PR #3906 at `cdf659522b1abcd9fd42d4ebdeb90a4b6012c11f` (2026-12-02).
