---
type: feature
title: "Complete pixel tile artwork editor"
ticket: 3
baseline_revision: 3ee59ddb7966165e40e0f8b43c95841085c8e79d
route: full
route_source: pinned
review: quick
review_source: pinned
lenses_ran: [arithmetic, host]
status: done
risk: high
---

## Intent

Complete every T-36 operation in our browser-led editor, retaining legacy append/overwrite modes and using entry 22 for persistent editable layers and source-to-output ownership.

## Scope and acceptance

Include pencil, dropper, fill, erase, line, ellipse, rectangle, replace colour, DOS 16 palette, RGB/key, clear, 90/180/270 rotate, flip/mirror, cut corner, skew wrap/broken, wrap-scroll, iso conversion, layer opacity, shade, greyscale, blur, motion blur, blocker/angle/length shadow, texturise and translucentise; disclose known/uncertain shared uses and return to board selection; unsupported image formats are named, never silently substituted.

Browser/DOM controls, focus and accessibility, pointer/pen/touch events and canvas presentation may use platform capabilities under ADR 0031; no pixel-identical editor chrome is required across hosts. Saved artwork and command outcomes remain specified. Keep palette selection, indexed image encoding and explicit colour reduction distinct. Previewing an effect does not dirty source; applying it is undoable, and editable adjustments are preserved by the source contract. Entry 23 owns cross-cell sheet interaction; entry 24 owns shared/local contextual relinking.

## Verification

Independent expected pixels exercise every listed T-36 operation, keyboard/numeric access, transparency and iso preview, preview/cancel and undo. Reopen editable layers/adjustments and render saved legacy tiles through the runner.

## Dependencies and decisions

Prerequisites: 1, 2, 22. Apply the epic Notes, format specs, AD-18/19/20/22/29 and ADR 0031; T-36 maps to CAP-16. Preserve same-version legacy data and residue, use existing document/history services and the shared browser, and keep host I/O behind platform-services.

## Remaining delivery and acceptance


<frozen-after-approval reason="Owner-approved effect storage">

- Keep editable result pixels and opacity in existing native artwork layers. Preserve the original raster as a hidden editable layer; do not introduce persisted effect operators or parameters. In the edited layer, replace only the chosen frame's cel. Preserve unrelated frames, layers and region identities.

</frozen-after-approval>
- Owner decision (2026-12-01): keep the VS Code `TextDocument` authoritative for `.tkrart` under ADR 0022. Defer new native pixel editing in VS Code while native save routes cannot veto a write whose recovery checkpoint failed (#3742). This does not change the legacy or browser save contracts.
- Owner decision (2026-12-01): defer publication of new native artwork pixels to [#3858](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3858) in Epic 15. Keep the effect storage requirements above for that work; do not count the prototype or existing metadata saves as native pixel-save delivery.
- Drawing and previews landed in #3778; stored transforms and wrap-scroll landed in #3792. Keep their accepted-gesture boundary: Save during a held pointer preview writes only the already accepted pixels; release commits the stroke separately.
- **Effects:** Legacy preview, all eight operations, exact pixels and one-step undo shipped in #3815. The accepted raster result and the preview match for the same settings. The native source-layer behavior remains separate.
- **Import and saving:** Given a supported image, review its pixels before replacing the current tile or using an explicit append/overwrite target. Treat undecodable inputs, formats the editor does not import, and colors or alpha the selected target cannot represent as named refusals, without changing accepted pixels or unrelated slots. Keep the original image untouched. Multi-tile extraction belongs to 13.4, not to this tool.
- **Permanent conversion:** #3876 exports all accepted tiles as a separate `.iso` with a transparent backing column and no source change. It does not alter the runner's ordinary 2D tile projection.
- **Shared artwork:** A successful native-source effect must not flatten other layers, replace the original file, or change existing region references. Use the approved `.tkrart` storage and history. 13.23 consumes the same raster operation service on a sheet selection, not a separate set of algorithms.

## Code Map

- `packages/editor-model/src/tileset-art-tools.ts` contains reusable DOM-free drawing/remap operations. Add a pure effect operation service for an RGBA rectangle; keep target-format validation at the document boundary.
- `packages/editor-model/src/tileset-art-document.ts` owns stored TST pixels and same-version writes. Reuse its normalized RGBA edit and revision check rather than add a second history or palette conversion.
- `packages/editor-ui/src/tileset-art-view.tsx` already renders the enlarged canvas, 1:1 and isometric previews and acquires the originating revision. `packages/editor-model/src/tileset-art-commands.ts` registers actions for the focused editor. Extend those routes with an explicit preview and Apply/Cancel beside the canvas, in the compact style of the connected editor.
- Implement [the preview and tile effect rules](../../../docs/editor-features.md#preview-tile-effects-before-applying) from the docs-first commit. [Native artwork source](../../../docs/spec/formats/native-artwork-source.md#stamp-path-identity-and-records) is a closed format; keep its exact fields.
- In the Stonework mock, both Sheet and Tile focus keep the artwork central. Tile focus keeps the sheet overview beside it and puts selection details in a narrow inspector. Keep effect controls in a compact contextual panel; do not replace the canvas or turn all parameters into permanent toolbar buttons.
- `packages/editor-model/src/artwork-source-document.ts` accepts only source record properties today; `packages/native-data/src/artwork-source.ts` preserves cel references. Native pixel effects need a real cel/payload write path that obeys the existing immutable PNG and checkpoint contract, not another branch of the TST codec. Account for the VS Code native-save limitation already tracked in #3742.
- Reuse `DialogService.pickFile` in `packages/platform-services/src/services.ts` and the byte-signature decoder in `packages/core/src/formats/image/index.ts`. The shared decoder supports PNG, BMP, GIF first frame, and supported JPEG variants. ICO is an editor import capability, not an engine format; WMF and any other unimplemented formats need an explicit limitation. Keep one-tile import separate from #1729's grid extraction.

## Remaining proof

- [x] Document effect parameters, alpha and palette refusal, source-layer ownership and the single-tile import format/crop rules before code.
- [x] Prove legacy effects with independent pixel fixtures, stale split previews, one-step Apply/Undo and exact saved bytes in Chromium and packaged VS Code Web (#3815).
- [x] Prove supported import, named refusal and overwrite of only the selected legacy slot using actual saved bytes in Chromium (#3817).
- [x] Prove append to the opened set, including an empty 16×16 set, from actual saved bytes; Undo restores original bytes and slot count (#3821).
- [x] Prove new and existing alternate legacy destinations, including recovery and stale review refusal (#3837), and render the saved tile through the runner.
- [x] Export a separate isometric tileset, decode exact saved pixels at multiple tile slots, and render that exported file through the runner (#3876).
- [x] Reconcile retained acceptance against the evidence below. New native artwork pixel publication and native effect save/reopen proof moved to 15.11 (#3858); VS Code native pixel ownership remains #3742.

### Retained acceptance evidence

Baseline `8b8e4d9a7e5015e16110ab25811a0d64186b3f4e` plus the palette regression in this closeout:

| Outcome | Proof |
| --- | --- |
| Drawing, grid and pixel cursor, keyboard/numeric routes, transparency, cancel and stroke undo | `editor-artwork.spec.ts` («art gestures stay private», «drawing keeps freehand segments») checks independent canvas pixels, untouched previews, Escape, exact source bytes and split-view Undo. «Recalls palette-bank colors» also asserts exact saved pixels after a filled rectangle, outline ellipse and the dedicated eraser. `tileset-art-tools.test.ts` adds independent shape masks, connected fill and global replace. |
| Brush palette, stored color and eyedropper | `editor-artwork.spec.ts` («recalls palette-bank colors», #3886) recalls separate DOS/custom slots, samples a known color without an edit, and proves both saved byte sequences. `tileset-art-document.test.ts` independently asserts indexed colors, transparency and exact undo. |
| Transforms, 1:1 and iso previews, permanent conversion | #3792 tests stored transforms and integer scroll; #3876/#3879 decode exact derived pixels, retain original/preview, render the downloaded `.iso`, and reject a key collision without a write. |
| Legacy effects, import refusal and destination publication | #3815, #3817, #3821, #3837; the independent expected pixels and save/undo cases above retain recovery, source bytes and unrelated slots. |
| Shared use, return to board, supported editable-source reopen | #3885 shows the shared-source warning before editing project artwork, but not for session copies. Its real board journey returns to the board and observes the changed tile while board bytes stay unchanged. #3752/#3767 (13.22) exercise the retained existing-payload save/reopen and checkpoint contract; new native effect pixel publication remains deferred, not passed. |

## Review Triage Log

| Finding | Verdict / route | Evidence |
| --- | --- | --- |
| Keyboard focus after Escape | Medium / patched in this slice | Chromium could not refocus the launcher before the command registry enabled it. #3811 tracks the regression, now covered after Cancel and Apply. |
| Rounding a one-pixel line at 30° | Medium / patched in this slice | The 30° sine approximation dropped the positive half below the tie. Independent shadow and motion fixtures compare the exact diagonal pixels. #3812. |
| Transparent-over-transparent overlay | Medium / patched in this slice | Source-over specifies zero RGB at zero effective alpha; the preview raster kept an old key. The fixture checks raw RGBA, not just how the canvas looks. #3812. |
| Motion blur weighted samples by alpha | Medium / patched in this slice | Only square blur weights alpha. The motion fixture distinguishes a simple average of all painted samples from alpha weighting. #3812. |
| Pattern and partial-alpha proof gaps | Medium / patched in this slice | Check both pattern-repeat axes and real TST persistence for a patterned erase and partial-alpha refusal, not only grayscale. |
| Save or blocker buttons lose keyboard focus | Medium / patched in this slice | Save locks Apply only; preview controls keep focus. Add and the last Remove return to the coordinate field. Chromium uses a real page Escape after Save. #3813. |
| Preview falls below the artwork at usable inspector width | Medium / patched in this slice | Reduced canvas basis keeps the preview beside the artwork in the standard-width workbench; a genuinely small split can still stack. #3814. |
| A solid stage background hides erased pixels | Medium / patched in this slice | The preview shares the pixel canvas checkerboard, so transparent output is distinguishable from opaque artwork. #3814. |
| Cancel while Apply awaits acknowledgement | Medium / patched in #3817 | Keep the preview open and Cancel disabled, including Escape, until the host replies. The delayed-reply test checks that a refusal re-enables Cancel without modifying the tile. #3818. |
| Unnamed image read failure | Medium / patched in #3817 | Both file adapters retain the selected basename after a read fails. The Chromium fixture removes the selected file at the read boundary and asserts the named failure. #3819. |
| Image picker unavailable in an editable session copy | Medium / patched in #3817 | The image chooser needs only a read port, not the folder asset-copy capability. Chromium imports into the session document without accessing project folders. #3820. |

**Internal snapshot concurrency note.** Tileset-art snapshots expose the `BinaryDocument` generation internally; delayed view edits send it through the existing `expectedRevision` option for authoritative host validation. This revision travels only in editor snapshots and never enters `.tst` bytes or paint/transform command payloads.
