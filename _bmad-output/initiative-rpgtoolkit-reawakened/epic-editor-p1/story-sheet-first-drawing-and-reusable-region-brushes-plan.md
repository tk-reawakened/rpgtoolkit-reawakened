---
title: 'Sheet-first drawing and reusable region brushes'
type: feature
ticket: 23
status: done
baseline_revision: 28db4d0478de1ae6586811ef1cf30d9163f8b768
route: full
route_source: auto
risk: high
review: thorough
review_source: pinned
slice_review_base: 1cf071f79addfb1657ea6d71099c15ae0b23f59c
lenses_ran: [blind-hunter, edge-case-hunter, verification-gap, intent-alignment]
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
- Native `.tkrart` retains its separate text authority. The earlier manifest-only slices add crop geometry and canvas growth; the native pixel continuation below adds browser-owned accepted pixel edits and honest publication refusal. New-payload save/reopen remains #3858, and VS Code pixel editing remains #3742. Keep #2322 open until the full acceptance audit and protected merge evidence are recorded.

- The retained native manifest-only crop editor edits one existing `(frame ID, region ID)` rectangle in place. Apply checks the previously displayed geometry, validates positive in-canvas bounds, preserves YAML outside the four coordinates, and participates in the existing undo/save/reopen lifecycle. It does not edit pixels, create native payloads, publish PNGs, add native placements, or change VS Code document authority.

### Native region-map slice

- Keep this slice's native geometry workflow visual without claiming pixel editing. The central **Region map** shows authored frame rectangles, not rendered artwork; say so visibly. Match the Connected Editor's compact overview, dominant central surface and adjacent inspector using the shared theme tokens. No painted placeholder, new payload, new placement, filesystem read or alternate document authority.
- Add `packages/editor-ui/src/artwork-region-map.tsx` and `artwork-source.css`. The component receives `artwork: ArtworkSourceSnapshot["artwork"]` and `onInspect: (frameId: string, regionId: string) => void`. Keep selected IDs and whole-canvas/focused-region mode local. Use native SVG coordinates and semantic keyboard-accessible controls, not inline styles, canvas-html or a new layout library. Register frame selection, region selection, focus/whole-canvas and inspect actions. A compact overview shows the selected rectangle against the entire canvas.
- In `artwork-source-view.tsx`, put the existing record/crop controls in the adjacent source inspector, preserving every draft and existing Apply/Discard/save gate. Mark each crop fieldset with its frame/region IDs. The map's **Edit selected crop** command focuses its existing X input; it does not apply a change. Import the new shared stylesheet from `tileset-browser.css` and include it in the browser static/offline-shell lists, VS Code host build and packaged extension asset list.
- Given multiple frames with different geometry for the same region ID, selecting either frame/region must show its exact rectangle and matching overview without changing source bytes or history. Whole-canvas/focused-region mode changes only the viewport. Keyboard selection must work as well as pointer selection; overlapping rectangles remain selectable through the named-region list.
- Given a crop edit accepted in the inspector or undone externally, the map and overview must show the accepted geometry, not unapplied input text. Switching frames must retain any unapplied fields. When a selected frame/region disappears, select a remaining valid record or explicitly show an empty frame; never show stale geometry.
- Add `artwork-region-map.test.ts`, retain the existing crop-draft tests, and extend `tools/browser/tests/editor-artwork.spec.ts` and `tools/editor-vscode-test/native-artwork-source-proof.ts` with these boundaries. Verify a narrow editor pane, inspect the actual UI alongside the mock, and exercise save/reopen with map selection in real Chromium and packaged VS Code. Keep #2322 in progress after this slice.
- The frame-switch edge test exposed #3938: a changed command set reached its new controls before `useEditorCommands` installed the new IDs. Construct the replacement registry during render when the set changes, retaining latest-context binding and the existing enabled-state update for stable sets. Verify the scope and workbench adapter consumers as well as the map.

### Native canvas-growth slice

The region map merged in [#3969](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3969). The next slice implements the existing Growth acceptance row for native manifests, under the [native artwork editor rules](../../../docs/editor-features.md#native-editable-artwork-source). It does not change the file format, #3742 TextDocument authority, or #3858/Epic15 new-payload publication deferral. Keep this story in progress.

- [x] Add source-preserving `growArtworkSourceCanvas(source, canvas)` in native-data and the `grow-artwork-source-canvas` document command with required `previousCanvas` and `canvas` two-number tuples. Refuse stale dimensions, any shrinking axis, unchanged dimensions, non-integers and existing dimension/aggregate limits without partial edits. Preserve other concurrent record edits. One accepted operation is one Undo entry.
- [x] Add a **Canvas size** fieldset in the source inspector with `canvas-width` and `canvas-height` numeric inputs, accessible names **Canvas width** and **Canvas height**, and registered `artworkSource.growCanvas` / `artworkSource.discardCanvasGrowth` actions. Share the existing geometry-draft mechanism with crop fields; do not create a second document authority or pending-edit convention. Keep unapplied values, stale baselines and newer input across delayed acknowledgement; scoped discard must preserve other drafts.
- [x] Prove exact two-value YAML edits, all IDs/regions/offsets/references and existing PNG bytes unchanged, bounds and stale refusals, one-step Undo/Redo, and no additional payload publication. Test both sides of each dimension and the aggregate all-frame boundary without allocating large rasters.
- [x] Exercise the real Chromium and packaged VS Code TextDocument routes: draft-only values leave the accepted map unchanged; Grow updates whole-canvas geometry and preserves the selected crop; native Undo/Redo and save/reopen retain exact source bytes and payloads. Inspect wide/compact UI against the Connected Editor hierarchy and obtain independent review of the final code head. Protected CI remains a merge condition, not a claimed local result.

The additive command-union scan found the codec, its model tests, the shared source view and its tests, and the existing export/AnyCommand union. The format stamp and stored history envelope are unchanged; old command variants are retained. Recorded golden/replay/snapshot files contain no artwork-source command variant in the literal sweep. A separate pre-existing scalar-draft namespace collision is tracked in [#3971](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3971), not silently included in this slice.

### Native read-only artwork preview slice

Owner continuation: implement real native pixels first, then visual named-region authoring and reference-preserving native brushes. Only publication of new payloads remains deferred to Epic 15. The older geometry-only slice's no-read restriction describes that delivered slice, not a permanent ban. Keep #2322 open until the full story acceptance is met. Work from `6c1b232a7186bf5c89503b613a5faae32b6370ee` in the isolated `feat/2322-native-artwork-preview` worktree; never change the owner's checkout.

- [x] Add a shared, cancellable `readProjectBounded(projectId, path, maxBytes, signal)` filesystem operation. It returns the complete accepted staged bytes through the existing platform result shape, but implementations must enforce the actual read bound before accumulating each chunk. Never implement it by calling whole-file `read` and slicing afterward. Browser folders and already-resident memory storage support it; other adapters explicitly return unavailable. Bind the operation to its original project and reject cancellation, overflow and changed input. The caller supplies the remaining aggregate allowance as part of the per-read limit.
- [x] Add `previewArtworkSource(options)` in `editor-model`, with required `projectId`, `sourcePath`, `sourceText`, `frameId`, `fs` and `signal`. Storage needs only `listProject` and `readProjectBounded`. Return `{ok: true, picture: DecodedTexture}` or `{ok: false, message: string}`. Resolve project paths without escaping the root, following links, accepting case-fold collisions or guessing missing records. The root text is the current authoritative document snapshot; resolve transitive managed source/frame/region references, enforce aggregate YAML/core/record/canvas limits and reject cycles before loading image bodies. Reuse the existing core image decoder and share canonical PNG/header checks with the native CLI rather than creating a second image decoder. Verify managed digests before decode; check raster dimensions and crop bounds before allocation. Charge unique files once, enforce observed encoded and decoded limits, and refuse excessive composition visits/live RGBA before allocating. The preview's 512 MiB aggregate encoded-input limit covers ordinary rasters as well as managed PNGs, with a 128 MiB per-file cap; this editor policy does not alter the native format. Compose recipe inputs, visible cels in layer order and replacement patches, including alpha-zero erasure, with the exact specified integer rounding. Keep temporary data local to the request; no writes or cached authoring authority.
- [x] Expose `sourceText` alongside `artwork` in the existing artwork snapshot so the preview uses exactly the accepted, potentially unsaved TextDocument contents. Do not change save authority. Mount the preview in the shared region-map workspace: actual pixels, transparent background, existing crop/focus outlines, compact overview and adjacent inspector matching the Connected Editor reference. Add a registered Refresh action. Abort obsolete loads and hide old pixels immediately on frame/source/refresh change; preserve all unapplied inspector drafts and selection behavior. Show clear loading, refusal and unavailable states, never placeholder or partial art. Input-free frames need no host filesystem capability.
- [x] Prove exact low-alpha/layer/recipe/patch results, signed destination clipping, stable frame/region lookup, duplicate canonical paths, missing/cyclic/colliding references, malformed PNG/digest/UTF-8, bounded stream overflow/change/cancellation, aggregate refusal before decode/allocation, late-result suppression, refresh and accepted-unsaved-source rendering. Keep boundary fixtures tiny or use byte/work accounting rather than allocating to production limits. Existing map and source-edit tests must still pass. Exercise the actual Chromium browser-folder path and packaged VS Code's honest unsupported-input boundary; preserve save/reopen and source authority. Inspect wide and compact screenshots against the Connected Editor reference. Obtain independent review of the final head and protected CI before merge.

Implementation ownership: filesystem contracts/adapters and their tests form one slice; shared preview planning/composition and reusable image inspection form another. The integrating session owns source snapshot propagation, shared UI, browser/packaged proofs, documentation and PR delivery. No implementation worker runs a whole build or suite while edits remain in flight.

### Native visual region-authoring slice

Continue #2322 in isolated `feat/2322-native-region-authoring`, initially based on preview PR #3998 at `2ad644557c2b5cf013115abca538437b1934f39b`. Preview PR #3998 passed protected CI and merged at `441937e6320fe9912795456b65df768e9af0ae25`. After the implementation workers joined and their work was committed, this slice was rebased onto that merged main and published as [PR #4009](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4009). The owner's checkout remains untouched and #2322 stays open. No new PNG publication, region deletion or brush placement is hidden in this slice.

- [x] Add source-preserving `addArtworkSourceRegion(source, frameId, regionId, name, rect)` in native-data. Atomically insert one global `{id,name}` and one selected-frame `{region,rect}` without regenerating existing records. Support valid block and flow/JSON lists, including empty lists, comments and CRLF; reuse the existing splice/reader conventions. Refuse missing frames, active/retired IDs, invalid names/rectangles and all native aggregate limits before returning an edit. Existing IDs, other frames and unowned bytes stay intact.
- [x] Extend `ArtworkSourceCommand` with `{type:"add-artwork-source-region", frameId, regionId, name, rect}`. Validate unknown command input, capture a fresh frozen rectangle for standalone history, and apply both source inserts as one command/Undo entry. Preserve native TextDocument authority through the existing generic VS Code codec route; never write a parallel source copy. Reuse the existing `set-artwork-source-region-rect` command and its `previousRect` stale guard for completed move/resize gestures.
- [x] Add registered Draw new region, Create whole-canvas region and gesture begin/update/finish/cancel actions in the shared map. Use browser SVG coordinate transforms and pointer capture rather than rebuilding browser layout. Creation includes both endpoint pixels and works in all directions; move clamps without changing size; four corner handles resize against the fixed opposite corner with minimum one-pixel size. Show a provisional outline only, commit once on release, and drop no-ops. Explicit cancellation, capture loss, frame change and disposal must never commit.
- [x] Allocate a fresh browser UUID-backed region ID for each creation, not a reusable counter; check identity at the writer boundary. Keep deterministic tests by providing controlled UUID results in the test environment. Preserve every unrelated field draft; disable only direct manipulation of a region with its own crop draft and all mutations in read-only/conflict/saving states. Handle accepted-snapshot-before-ack and ack-before-snapshot ordering without selecting or focusing a nonexistent/newly unrelated record. Keep keyboard creation and numeric crop editing equivalent to the pointer route, including unsupported-preview hosts.
- [x] Prove source preservation, fresh/retired ID rules, invalid/boundary and stale refusals, borrowed tuple safety, one-step Undo/Redo, separate gestures, actual signed pointer geometry, all corner clamps, cancellation/no-op, overlapping regions, delayed acknowledgements and draft isolation. New unit cases run individually below one second and have negative sensitivity evidence. Parent verifies real browser draw/move/resize, exact save/reopen and unchanged payloads, plus packaged VS Code creation/Undo/Redo/save through its TextDocument. Inspect wide/compact views against Connected Editor; record bounded browser-test exceptions where needed. Independent exact-head review and protected CI precede merge.

Shared interfaces and ownership: the model worker owns native-data artwork writer/exports/tests and editor-model artwork command handling/tests; the UI worker owns region-map/source-view interactions, styling and their unit tests. The integrating session owns documentation, browser and packaged-host journeys, final joins and PR delivery. The new command's fields above are the shared contract. Map-to-view callbacks may remain internal; all host mutation crosses the existing document command path. No whole build or suite runs mid-flight.

Impact scan: `ArtworkSourceCommand` is consumed by the model codec, `AnyCommand` union and shared artwork view; region strings occur in their unit fixtures. VS Code uses the generic codec route rather than an artwork-specific command switch. Existing serialized variants are unchanged; this is an additive authoring command, not a runtime/save or native-file schema change. The declared `ArtworkRegionMap` callers are the shared source view and its map tests.

Region slice closed: PR #4009 merged as `bf38e59f31cebc40279aa9500578874f141da536` after both independent reviews and protected CI run `47161932846` attempt 2. The unchanged-head retry passed; the separate intermittent macOS worklet-meter failure remains tracked in #4010. The clean, merged region worktree was removed after preserving its screenshots outside the checkout.

### Managed native tile preview slice (#4001)

Continue #2322 on isolated `feat/2322-native-managed-tile-preview`, based on merged main `bf38e59f31cebc40279aa9500578874f141da536`. This fixes the existing managed-sample viewport prerequisite; it does not claim native tile creation, tileset ownership, scene placement or full #2322 acceptance.

Specification anchors: `docs/spec/formats/native-tile.md#geometry-and-program-activation` and `docs/editor-features.md#edit-reusable-collision-and-place-pack-assets-story-1217`.

- [x] Add `previewManagedArtworkSample` to editor-model, accepting project ID, a managed sample tuple, bounded project filesystem and cancellation signal. Resolve and bounded-read the saved root manifest, validate the requested frame/region before decoding, and reuse the existing artwork composer. Return exact frame pixels with the selected crop rectangle, or an actionable failure. Preserve `previewArtworkSource`'s public result contract and all its preflight, cycle, digest, aggregate budget and cancellation guarantees; do not duplicate composition or decode just to discover bounds.
- [x] Wire the shared native geometry view through the existing bounded preview-storage host seam. Keep ordinary raster/pack reading unchanged. A managed owner has no declared picture frame until its actual crop resolves; render the crop at tile-local origin and distinguish navigation extent from picture bounds. Key accepted results to sample identity and asset revision, cancel superseded loads and reject late completions. Geometry-only edits must not unnecessarily reload unchanged artwork.
- [x] Prove a non-square, offset managed crop, missing/invalid references, explicit unsupported bounded providers, cancellation/stale completions, asset refresh, first-cel behavior and ordinary raster/pack regression cases. Verify the actual browser viewport and packaged VS Code's honest unsupported state with geometry editing retained. Record short-test timings, negative sensitivity evidence, independent reviews and protected CI before merge.

Local implementation evidence: focused production builds, four affected test-type configurations and scoped ESLint pass. The five model/UI test files pass all 57 cases; managed UI cases take 1–29 ms in that run. Eight existing native-artwork browser journeys pass, followed by the corrected managed-tile journey passing in 2.7 s with real crop/color-key canvas pixels, linked crop refresh, refusal/recovery and unchanged source/payload/checkpoint assertions. The packaged VS Code artwork-source proof passes with managed tile geometry save/reopen retained and honest unknown picture bounds on its whole-file-only provider. Wide and compact screenshots were inspected; the existing compact stacked panes leave less canvas space, while native brush integration must still replace the empty legacy-only palette.

Isolated Node load-hook perturbations (no worktree mutation) remove managed color-key application and synchronous canvas replacement separately: each fails its specific RGBA assertion; the unmodified case then passes in 68 ms. Review/verification findings are tracked in #4012–#4016 (color key, stale bitmap, WebCrypto settling, invalid missing-region fixture and incorrect SVG-title selectors). Independent review and protected CI remain pending.

Shared contract: the new model result is `{ok:true,picture,rect}` or `{ok:false,message}`; `picture` is the existing `DecodedTexture`, and `rect` is the exact readonly `[x,y,width,height]` region tuple. `ManagedArtworkSamplePreviewOptions` exposes the existing managed sample shape and the same filesystem/signal types as `ArtworkSourcePreviewOptions`. The UI receives required nullable bounded `previewStorage`, following `ArtworkSourceView`; the ordinary optional `readFile` adapter stays unchanged. The model worker owns composer/helper exports and model tests. The UI worker owns native-geometry view, mount wiring and their unit tests. The integrating session owns these docs, browser/VS Code proofs, final verification, review and delivery.

Remaining native-brush integration must supply observed transitive source/payload inputs to scene build verification and revision invalidation, rather than attaching an untracked `resolveManagedCrop` callback. Repeated regions from one source should reuse a bounded composition within an operation. Native creation still needs collision-safe persistence/opening through each host's authoritative document lifecycle and explicit tileset owner/output-slot authoring; the existing legacy `.tbm` brush service is not that implementation. Only new managed PNG publication remains deferred to Epic 15/#3858.

### Managed artwork scene-build slice

Continue from merged preview PR #4017 at `9f71e03213e92dfef245f62415b8689fdfbacdd1` in `/tmp/tkr-2322-native-managed-scene-build`, branch `feat/2322-native-managed-scene-build`. The clean previous preview worktree and its merged local/remote branch were removed after ancestry verification. The owner's checkout remains untouched.

Recommendation: complete the real saved-source-to-scene path before offering **Use as brush**. A palette that can display a managed tile but cannot build or launch its scene would be misleading. Reuse the existing composer and target-owner transaction, not a second rasterizer or a callback that bypasses dependency tracking. This is still prerequisite work within #2322; native brush creation/placement and the overall acceptance remain open.

- [x] Split shared artwork preparation from composition. A saved-source preparation validates the entire closure, returns canonical input fingerprints and planned composition work, and composes root frames lazily once. Inventory uses the preparation without decoding pixels. Preserve accepted-text blank previews, saved-blank full validation, exact cancellation handoffs, immutable request capture, SHA-before-decode and aggregate refusal behavior.
- [x] Add producer-scoped input provenance to scene output ownership, shared by content-addressed manifests. Keep previous records as ownership evidence without treating them as managed freshness. Refresh receipts for changed inputs even when output bytes are unchanged, without unnecessary file/history writes. Preserve producer conflicts and pending markers; stop on the first failed write and report untouched remaining outputs. Provide the same read-only freshness check to launch and package preflight.
- [x] Bind scene compilation and inventory to the actual project identity and bounded provider. Remove the untracked managed resolver injection. Group managed sample computation while encoding into the original numeric slots, retain at most one managed closure, and charge composition work before running it. Keep verification snapshots as hashes and read bounds rather than retaining every managed encoded payload. Reverify managed inputs through bounded reads, never a whole-file fallback.
- [x] Supply producer-specific dependency fingerprints: a shared tileset depends on its own binding, tile documents and transitive samples, not the consuming scene. The scene-owned board includes its relevant native inputs. Preserve existing captured-byte package checks and frozen-launch hashes; add artwork refresh signals to the actual VS Code watchers.
- [x] Prove real managed pixels from two regions and a distinct later frame, noncontiguous slots/reservations, two scenes sharing a producer, changed transitive bytes with unchanged pixels, missing/retired/digest-invalid inputs, bounded revalidation, cancellation, partial receipts and refusal without a bounded provider. Run the compiler's callers' focused tests, actual browser build/rebuild/Play proof and packaged VS Code refusal proof. Inspect the scene surface beside the Connected Editor reference without claiming the outer 30.3 layout is delivered.

Implementation ownership: one worker owns artwork preparation/composition and its tests; another owns build ownership/freshness and its tests. The integrating session owns compiler/inventory, slot ordering, real host callers, package/launch integration, public exports, browser proofs and this plan. Workers do not run broad builds while integration is in flight. New output provenance is an explicit required nullable field; ordinary unmanaged lowering sets it to `null`, and managed compilation supplies it. No authored format, runtime slot identity, managed-payload publication or package-admission decision changes.

Independent reviews of `dbef8876c3d67a8d57502a6416b3a98cb1144585` against `f36f8d10d94a4210ae0c8a38abb4d81f50a8a444` found publication, capture and scheduling gaps. Track each in #4061–#4072 and fix them before this slice can merge; the earlier 141 focused tests do not establish these missing boundaries.

Corrective shared contracts:

- Keep snapshot `RunDocument` unchanged. Generated-board `expectedFiles` uses a separate `RunExpectedFile` with required `path`, `sha256: string | null`, and `readLimit: number | null`: a null digest requires path absence and has a null bound; a positive bounded receipt is read through the original project capability and must match exactly. No new optional fields or compatibility aliases.
- `RunStartGuard` becomes `{check, signal: ReadSignal | null}`. `PrepareRunOptions` explicitly carries `guard: RunStartGuard | null`; capture checks it between filesystem operations, bounded reads use its signal, and hosts check it again at the actual player handoff. Migrate all declared consumers and recorded examples together; do not change runtime snapshot hashing or archive admission.
- Successful scene compilation exposes canonical `scenePath`, actual `authoringInputs`, and a synchronous `checkPublication()` that checks cancellation/live authoring state without rereading every input for every output. The existing ownership instance is shared: pass this operation-specific check as the final `ownership.write` argument, explicitly nullable with a `null` default, after its existing input-verification callback. `writePreparedTerrainSceneProject` supplies it; do not attach one scene's signal to the shared ownership constructor. The read-only freshness result includes `expectedFiles` for verified receipt/manifest bytes and pending-marker absence, to bind the later frozen capture.
- One correction worker owns publication/freshness and its tests; one owns cross-producer lowering, complete input overlap checks and compiler dependency evidence; one owns shared run capture and its host-service consumers. The integrating session owns package inventory/capture, scene launch callers, accepted-text blank preview, docs, browser/packaged proofs and final delivery. No worker runs builds or broad tests before the join.
- Preserve the established Save-before-Play UI flow. A successful automatic rebuild may refresh metadata-only provenance before launching; read-only preflight itself still refuses stale evidence rather than repairing it.

Closing verification for [PR #4075](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4075): 282 focused unit tests passed, with affected production/test type checks, changed-file lint and the packaged editor build. Fourteen load-time guard reversions failed their targeted assertions; the restored managed compiler file passed all 36 cases. The two real 4 MiB optional-closure budget cases passed individually in 501/509 ms. The real Chromium proof passed saved pixels, stable slots 1/3/5, provenance-only rebuilding and refusal after a scene edit during delayed player readiness. Packaged VS Code passed all 15 harness tests and actual native scene/recovery, role-refresh, board-import and geometry journeys, including independent Preview, Save and Play refusal without bounded reads. With delivery of the actual managed Preview response withheld after the ordinary journey passed, the named Preview status remained empty and its assertion failed despite the inventory refusal banner; restoring delivery passed. Both independent final reviewers reported no outstanding findings. Protected CI remains required before merge.

Visual review: the actual 1600 px and 560 px scene surfaces remain the existing terrain form, not the Connected Editor artwork workspace. The compact shell also leaves little vertical space for the document. The reference's artwork tab was opened and inspected alongside these screenshots: keep the artwork canvas central, put the selected-region preview and **Use on board** together beside it, and use contextual inspection rather than adding more fields to the scene form. Native tile creation and reference-preserving placement on two boards remain open; none of the four overall acceptance items above is closed by this compiler prerequisite.

Independent rereview of `e445be39aad4dc1e0517e79356303cce284fd45b` found additional admission-boundary gaps despite those passing checks. That review kept the slice open for #4076–#4080 and #4082–#4086: guard inside ownership storage mutations, failure-stop crop scheduling, bounded shared pack/inventory reads, canonical nested layout, current metadata on reuse, late/case-aliased pending absence, edit-undo handoff refusal, cancellation inside preflight traversal, and live capture guards without signals. The clarified contract was committed before these corrections; their closing verification is recorded above.

Accepted-revision seam: expose the shared `BinaryDocument`'s existing model/history generation as a read-only `editRevision` getter. Capture it after Save, use it to abort preparation while subscribed, and compare it again at real player readiness after the subscription is disposed. Do not compare snapshot object identity (save-status publications replace it), infer revision from equal text/history rows, or retain a listener beyond its request. The getter is local document state; it adds no snapshot, native-file or run-wire field.

Independent review of `eaa9c7c0c5341cfee0df74efe125a7073609fe8e` against `4e1587c450845eb7852720c2040c48ccb4d5af73` found the remaining boundaries tracked in #4090–#4096: recheck receipt/manifest evidence at each reused output, preserve the first managed fingerprint and byte bound through later preparations, stop required discovery failures before other reads, discover inventory-wide managed bounds before ordinary raster reads, propagate crop acceptance failures without finalizing incomplete producers, recheck pending absence after the final snapshot digest, and observe the actual packaged Preview response rather than an existing inventory message. The previous 240 passing focused tests and packaged journey did not close these cases; the corrected proofs and final independent reviews above do.

Integration corrections additionally preserve ordinary crop error accumulation and slot-ordered locations (#4097), retain prototype-backed filesystem provider methods through bounded readers (#4098), and restore the extracted inventory failure and managed-sample success types (#4099). Their regression and affected-package type checks are part of this slice's closing proof.

### Native region brush integration

Contract-first continuation from reviewed `1558a7386d417f2467645b6dbd0b1f1f2b7796e0`. The managed scene-build prerequisite merged in PR #4075 at `af7612`, after the independent audit repair in #4174; the separately discovered vendored sanitizer repair merged in #4198 at `d528d1e18d4c47aaec701c9e95b98bb9268944b6`. Neither repair weakens the protected gate.

The [native brush authoring contract](../../../docs/editor-features.md#native-region-brushes) uses an existing `.tkrtst` as the saved native brush, recipe-only `.tkrart` as the link to the original crop, and `.tkrtle` for cell identity. Aligned named region rectangles define layout; palette order and generated slot strings do not. A `.tkrscn` remains one board. The `.tbm` route stays legacy-only. This avoids silently rebinding a native brush when an old generated target is reassigned, without introducing a format, sidecar, metadata convention or managed-PNG publication.

Creation reuses checked ordinary-file creation and checkpoint groups, adding creation-only final-write and recovery guards rather than inheriting replacement consent. The owner-approved non-atomic convention already exists for programs, new projects and board upgrades: warn visibly, recheck immediately before writing and serialize same-editor collisions. Do not promise exclusive creation where the host cannot supply it or bypass #3858.

- [x] Independently review and commit the contract before implementation (G7). No separate merged-docs-PR gate is invented; the reviewed #4075 branch can supply the prerequisite while its protected merge remains blocked. Keep frozen intent and overall acceptance items open.
- [x] Implement shared preparation and creation: immutable saved/canonical source tuple, proposed derived-root aggregate validation, exact detail-1 alpha encoding, transparent padding, allocation of every geometric cell, stable native documents/slots, target ownership/claim checks, one creation-only checkpoint group and live publication guards.
- [x] Implement native tileset brush resolution and one-command scene stamping. Derive positions from common-source/frame rectangles; gaps skip and transparent allocated cells do not. Require unique forward tile ownership, matching member/scene projections and a valid complete forward allocation. Add targeted source-preserving override edits rather than a floor/palette/shading writer. Preserve commented unrelated entries, final-run data and all shading; revalidate both view/floor/anchor/selection/revision and the resolved native graph/ownership inventory before acceptance, refusing stale input without partial changes.
- [x] Integrate registered actions and selection preview beside the artwork canvas, with a project-scoped native brush chooser usable after reopening the workspace. Use the ordinary `.tkrart` route for Open artwork; do not assume `.tkrtst` already has a visual editor. Share brush selection across native scenes and retain honest bounded-reader refusal in unsupported hosts.
- [x] Prove a multi-cell crop through create/reopen, two native scenes and real runner pixels. Move the source crop, grow its source, reorder the palette and reassign the generated target; existing native references and geometric cell positions must remain intact. Cover partial/transparent/gap cells, non-first frames, one-step Undo/Redo, projection/owner refusal, commented overrides, final-run residue, late collisions, cancellation, partial receipts/retry and host refusal. Ordinary and animated legacy brushes remain unchanged.
- [x] Inspect actual wide/compact and keyboard surfaces against the Connected Editor artwork tab, run focused behavior/caller checks and failure-sensitive host proofs, obtain independent final-head review, then use protected CI. PR #4220 merged as `27af682c4bbaa5b067d15cda2cc9d58a16e511b6` after run `47333054419` passed at reviewed head `6b79c358adf9b43217b9a9e3c0189e71c5d7791c`. #2322 remains open for native pixel editing.

Implementation anchors: `artwork-region-map.tsx` owns selected frame/region and the central surface; `artwork-source-view.tsx` owns accepted source/draft/save state. `prepareManagedArtworkSource` supplies bounded composition; proposed-root preparation must include the new document rather than validate its original source alone. `planSceneTileSlots` supplies forward allocation/encoding authority, not native brush layout. `TerrainSceneCommand` owns `tileOverrides`, but its current whole-field writer refuses commented lists and needs targeted insertion/update. `checkpoint-groups.ts` and `project-path-write-lock.ts` supply recovery/serialization; their current replacement behavior is not sufficient for creation-only retry. These are starting points, not claims that the new APIs exist.

Two independent static design reviews approved the revised contract after correction. Their findings are tracked individually in #4111–#4121 and #4123–#4125: native identity rather than reverse legacy slots, output claims, forward compatibility, derived-root budgets, transparent cells, exact encoding, retained residue, creation-only recovery, live guards/receipts, native reopen, receiving authority, comment-preserving edits, complete allocations and graph freshness. The rejected `.tbm` representation was replaced, not retained as a native fallback. These are contract corrections; implementation and failure-sensitive proof remain required before resolving their behavior claims.

The review also identified the separate pre-existing legacy tinted-stamp/light-bake defect #4122 by static inspection. It is not changed by this slice; native brushes have no tint and preserve shading and lights. Both final reviewers reported no remaining contract findings. No code or runtime verification is claimed by this design review.




## Plan Change Log

## Review Triage Log

Native region-map review at `d9c6db7ce1c2b2e8f5b97d597497243581af7094` against `1828b8c51837f7097687cb1acd838bb6966f09fd`: both independent lenses requested changes. Duplicate findings are consolidated below; none is deferred with pixel editing.

| Finding | Disposition | Proof required |
| --- | --- | --- |
| Changing frame command sets leave obsolete registrations (#3938) | Accept: bind each declared set before rendering its controls | Distinct-region frame switches and removed selections |
| Valid hyphenated source IDs fail command registration (#3939) | Accept: lossless command-ID encoding, unchanged authored IDs | Distinct hyphenated/non-hyphenated targets select and inspect correctly |
| Map palette commands disappear in the inspector (#3940) | Accept: mount-owned document root, shared ancestor scope, bounded inheritance | Actual palette actions from property and focused crop fields; no background leakage |
| Inspect remains enabled for disabled crop fields (#3941) | Accept: share document edit availability; leave navigation enabled | Read-only, conflict and saving cases; restored editability |
| Focused viewport tabs to clipped shapes (#3942) | Accept: focused-map tab order excludes non-selected shapes | Separated crops, named-list selection and whole-canvas keyboard access |
| Palette Escape loses SVG invoker focus (#3943) | Accept: restore focusable SVG invokers | Real Chromium SVG focus → palette → Escape |
| Enclosing rectangles hide selection in forced colors (#3944) | Accept: final decorative selection outline | Forced-color enclosing-region proof; unchanged hit targets |
| Region command lookup and batch registration are quadratic (#3945) | Accept: indexed lookup and linear batch registration | Deterministic work counts plus replacement, order and unregister behavior |
| Inspector proof covers only the first frame | Accept: strengthen host journeys | Assert the second frame's actual crop input receives focus |
| Packaged/offline style delivery is not asserted | Accept: computed-style assertions on actual hosts | Offline reload and packaged VS Code map layout |
| Duplicate document surface disables shared Save (#3952) | Accept: preserve the boundary supplied by `mount` | Layer-name checkpoint closure and crop palette Save journeys |
| SVG `tabIndex` casing prevents real keyboard focus (#3953) | Accept: lowercase SVG `tabindex` | Actual map focus before the palette opens and after Escape |
| Compact navigator wastes space beside a single-column region list (#3955) | Accept: full-width, intrinsically wrapping list tracks | Inspect the actual 560 px screenshot |
| Review-fix integration and failure diagnostics defects (#3950, #3951, #3954, #3956) | Accept: restore the program-focus ref, correct the nested-scope fixture, settle keyboard events, assert scalar DOM identities | Scoped typechecks and bounded positive/negative regression runs |

## Code Review

### 2026-12-04 — Native brush implementation review

Initial review triage: **0 decision-needed, 13 patch groups, 1 defer, 4 rejected findings**. The candidate was HEAD `e0686975e5cf5dc0bfc2f7d2e0869ef16717323a` plus patch SHA-256 `be8c2d31d76a1e7e05f4ef49dd101b99ed39b60ed900b329d78171aa52e5dd80`. All four lenses returned; three used a lower-capability fallback. Their source-backed findings are actionable, but this does not satisfy the final same-capability review gate. The owner has already authorized applying corrections and continuing to protected PR review/merge. No overall acceptance or story status changes.

- [x] [Review][Patch][high] #4149 Wire the actual `.tkrart` TextDocument provider, its accepted revision and shared session; prove supported browser creation/stamping and actual packaged VS Code refusal. The generic binary-document implementation is not the registered provider.
- [x] [Review][Patch][high] #4153 Supply creation-only revalidation to every actual web and VS Code **Project recovery** environment, not only an unused workspace store.
- [x] [Review][Patch][high] #4156 Keep cancellation separate from authoritative completion so late durable partial receipts are not discarded by the bridge.
- [x] [Review][Patch][high] #4160 Exercise the real host authorization boundary, including dirty/read-only/conflict/saving/project/revision refusal with no publication.
- [x] [Review][Patch][high] #4137 Migrate required nullable view-context fields in tool tests and conformance callers as well as production hosts.
- [x] [Review][Patch][medium] #4154 Retain prepared brush facts across accepted scene edits; verify the current stamp revision instead of forcing a full preparation after every edit/Undo.
- [x] [Review][Patch][medium] #4155 Remove redundant expensive guards during capture while retaining current-project checks and full checks at publication/retry boundaries.
- [x] [Review][Patch][medium] #4150 Disclose cell dimensions, native files and future generated target before writing, without encoding artifact bytes just to render the plan.
- [x] [Review][Patch][medium] #4157 Report an acknowledged selection truthfully; a later source revision does not undo the host's selection.
- [x] [Review][Patch][low] #4158 Do not offer an operational native brush port for a scene with no resolved owning game.
- [x] [Review][Patch][medium] #4159 Prove cancellation after the first native write retains its receipt and leaves later files unattempted.
- [x] [Review][Patch][medium] #4163 Canonicalize nested/case-variant generated targets consistently in creation and retry; prove nested claims, links and incompatible ancestors.
- [x] [Review][Patch][high] #4151 Complete two-scene exact runner-pixel, source-growth, palette/target change, non-first-frame, real Redo, keyboard and legacy-brush regression proofs; do not count legacy-only component tests as native interaction coverage.
- [x] [Review][Defer][medium] #4162 Per-game aggregate inventory admission — pre-existing in `terrain-scene-project.ts:99–153` and inherited by the new ownership scan. The native reader bounds individual documents and artwork closures, but no common per-game document-count/byte policy exists. Define that policy before adding a new rejection threshold; no large failure or exhaustion incident was run or claimed.

Every original finding retains its verdict below; grouped entries above do not erase duplicate evidence:

| Finding | Verdict | Evidence and disposition |
| --- | --- | --- |
| Blind 1: unreachable recovery policy | high | Actual web recovery environment omits the callback; VS Code has additional separate recovery environments. #4153. |
| Blind 2: native selection corrupts legacy stamp state | false | `board-view.tsx:172–176` loads a bitmap stamp only for `kind: "bitmaps"`, never native `kind: "tiles"`. Tile-bitmap editing explicitly refuses a non-single-tile brush. Changing the shared selection is the intended project-brush action. |
| Blind 3: prepare on each scene revision | medium | Effect dependency and cached host revision force unrelated inventory/composition work and clear the preview. #4154. |
| Blind 4: repeated full capture scans | medium | Capture invokes the same costly guard before each target even though no native target is published during capture. Between-write freshness guards remain required. #4155. |
| Blind 5: absent pre-write plan | medium | The rail has no footprint/files until after creation in the frozen patch. #4150. |
| Blind 6: cancellation loses receipt | high | Bridge abort resolves and removes its pending entry before the authoritative checkpoint result. #4156. |
| Blind 7: false selection cancellation | medium | The UI contradicts a successful selection response solely because revision advanced afterward. #4157. |
| Blind 8: no-owner dead tool | low | The host creates a private fallback session but still exposes the operational port; every prepare refuses. #4158. |
| Blind 9: mid-write cancellation gap | medium | No controlled after-first-write invalidation case existed. The review's suggested line-removal result was not executed and is not claimed as evidence. #4159. |
| Blind 10: host authorization gap | high | Model and mocked-port tests do not call the actual host authorization gates. #4160. |
| Blind 11: no aggregate inventory admission | medium | Confirmed pre-existing complete-project scanning, separate from bounded artwork closures. Deferred #4162; no arbitrary new limit added. |
| Blind 12: missing tool view contexts | high | Four tool/conformance mounts omit the new required nullable port. #4137. |
| Blind 13: nested/case-variant output handling | medium | Canonical target resolution must be consistent in creation and retry; nested create/retry/claim tests were absent. #4163. |
| Edge 1: wrong `.tkrart` provider | high | Registration uses `native-artwork-source-text-editor.ts`, not the generic `GameDocument` path carrying the new handler. #4149. |
| Edge 2: absent revision/session forwarding | high | Actual TextDocument initialization/snapshots lack the fields the new bridge requires. #4149. |
| Edge 3: web retry environment | high | Actual recovery UI constructs the environment without creation revalidation. #4153. |
| Edge 4: VS Code animation retry environment | high | Animation recovery is a separate environment lacking the native policy. #4153. |
| Edge 5: retry claim unsupported by shipped surfaces | high | The model callback is insufficient evidence for either host's actual retry UI. #4153. |
| Verification 1: supported packaged host proof | partially confirmed, high | The frozen packaged proof does not reach the actual provider refusal (#4149). Its demand for successful packaged creation contradicts the existing bounded-reader contract: the current VS Code adapter supports only whole-file reads in both desktop and Web. Positive creation/stamping belongs to the supported browser provider; actual host authorization remains #4160. |
| Intent 1: no pre-write disclosure | medium | Same visible missing plan as Blind 5. #4150. |
| Intent 2: Use on board does not navigate/paint | false | The native-brush contract explicitly makes selection non-painting; full 30.3 navigation is outside this slice. |
| Intent 3: only one scene/preview pixels | high | The frozen journey lacks the required second scene and runner framebuffer assertion. #4151. |
| Intent 4: growth and host rebind coverage | medium | Crop movement alone does not prove source growth plus palette/target changes across reopened scenes. #4151. |
| Intent 5: first-frame-only fixtures | medium | A wrong first-frame lookup would not be detected by the original fixtures. #4151. |
| Intent 6: links/ancestor edge coverage | medium | Existing destination collision tests do not exercise these path types in brush creation. #4151/#4163. |
| Intent 7: no host Redo proof | medium | Model Redo does not establish the actual host history integration. #4151. |
| Intent 8: no brush keyboard proof | medium | Existing map key tests do not exercise the new rail and stamp controls. #4151. |
| Intent 9: legacy regression evidence | medium | Run existing real legacy bitmap/animated-brush callers, rather than inventing a new echo assertion. #4151. |
| Intent 10: unsupported packaged surface unproved | high | The proof stalls before observing the host refusal. #4149. |
| Intent 11: eleven legacy-only scene tests | medium | Their `nativeBrushes: null` fixtures do not exercise the new branch. Add actual component interactions. #4151. |
| Intent 12: Open artwork opens derived source | false | The contract requires the brush's ordinary `.tkrart` route; the derived recipe is its authored source. It does not require automatically unwrapping the original sample. |
| Intent 13: creation-side button is session-local | false | Durable reopening is provided by the saved native tileset chooser; recreating session-only creation receipts is not required. |

Rejected appendix: Blind 2, Intent 2, Intent 12 and Intent 13 are rejected on the specific contract/caller evidence above. Full native pixel editing and full Connected Editor navigation were not claimed by this candidate; #2322 and Epic 30.3 remain open. Additional directly observed integration fixes #4141–#4148 and visual/accessible rail corrections #4152/#4161 remain part of the slice's closing checks.

Host-capability adjudication: `docs/editor-features.md` retains geometry/source editing but refuses dependency-backed preview and creation in the current VS Code filesystem adapter. The final packaged Web brush journey passed with the actual bounded-read reason, no additional whole-file creation probe, disabled scene brush controls and no fabricated footprint. It also proved fatal UTF-8 refusal, valid U+FFFD, external source reload and accepted geometry Undo/Redo. An earlier isolated desktop observation confirmed the same provider limitation, but is not claimed as final-head desktop verification. Successful creation/reopen/stamping is verified separately through the browser's bounded provider.


### 2026-12-04 — Managed discovery correction review

Code review complete: 0 decision-needed, 5 patch (applied), 0 defer, 0 rejected. Two independent read-only reviewers inspected the frozen correction diff against `eaa9c7c0c5341cfee0df74efe125a7073609fe8e`, with main pinned at `4e1587c450845eb7852720c2040c48ccb4d5af73`. Publication/capture review found no additional defect; compiler review identified the corrections below. All were applied under the owner's standing unattended-delivery authorization and rereviewed with no outstanding findings. The closing positive and negative proofs passed; protected CI is still the merge gate.

- [x] [Review][Patch][medium] #4104 Stop discovery on required frame/region lookup failures, without rejecting unused tuples from the same source — `terrain-scene-project.ts:209–213`; otherwise later sources and earlier ordinary raster reads run before refusal.
- [x] [Review][Patch][medium] #4105 Prepare required roots before optional roots — `terrain-scene-project.ts:185–192`; an optional root can otherwise read a required dependency unsuccessfully and cause a retry as a root.
- [x] [Review][Patch][medium] #4106 Use an earlier mixed producer whose managed tile has a different raster — `managed-scene-build.test.ts:343–356`; the former fixture also passed under managed-first producer sorting.
- [x] [Review][Patch][medium] #4107 Preserve failed revalidation of an already-required input when an unused transitive root encounters it — `terrain-scene-project.ts:185–193`; otherwise a confirmed same-length change is discarded and the old required revision is published as current. Unrelated optional failures must remain nonblocking.
- [x] [Review][Patch][medium] #4108 Refuse an optional closure's insufficient remaining budget before rereading a known larger input — `terrain-scene-project.ts:157–164`; budget exhaustion in unused artwork is not evidence that the required input changed.

Rejected: none.


### 2026-12-02 — native geometry-map re-review

Two independent, read-only reviews examined the frozen working diff `f8aea5200060325cc2980418899dae5fcad2544b7eac45172baced25d2ba9414` against `1828b8c51837f7097687cb1acd838bb6966f09fd`. Triage: **0 decision-needed, 10 patch, 0 defer, 5 rejected**. The owner has authorized applying fixes and continuing through protected PR review and merge.

- [x] [Review][Patch][high] Mark SVG selection as selection for the command-control audit (#3958) — `artwork-region-map.tsx:115`; it already dispatches a registered command.
- [x] [Review][Patch][medium] Transfer map focus when palette selection clips or removes its invoker (#3959) — `artwork-region-map.tsx:69–70`; actual disjoint-region and frame-change focus assertions pass.
- [x] [Review][Patch][medium] Keep the focused crop's keyboard indicator visible inside its clipped viewport (#3960) — use a non-scaling SVG focus stroke, and suppress the native outline on both pointer and keyboard focus.
- [x] [Review][Patch][medium] Pair forced-color hover text and background (#3961) — `HighlightText` and `Highlight` remain readable after the shared background transition.
- [x] [Review][Patch][medium] Resolve captured actions against the live scope registry (#3962) — a reused DOM node cannot authorize removed commands from an old registry.
- [x] [Review][Patch][medium] Preserve unselected overlapping crop outlines in forced colors (#3963) — transparent crop fills preserve geometry before and after selecting an enclosing crop.
- [x] [Review][Patch][medium] Clip focused content and pointer targets to the authored crop (#3964) — an inner SVG viewport excludes aspect-ratio margins from crop hit targets.
- [x] [Review][Patch][low] Exercise real SVG keyboard acquisition and both Enter and Space; compare painted focus and blur states.
- [x] [Review][Patch][low] Prove the narrow inspector stacks and its focused field is visible; retain both inspector and navigator screenshots.
- [x] [Review][Patch][low] Strengthen crop-save boundaries: unchanged PNG bytes, frame/region selection without checkpoints, exact palette Save from a focused crop, and post-save inspection.

The added proof fixtures also exposed and fixed #3965–#3968: invalid component data props, absent pre-save history, a transition-sensitive hover assertion, and ambiguous Save/Save As search selection. These are test-harness fixes, not changes to product save semantics.

Bounded review at `099d43e52e` found one remaining #3959 ordering: zooming through the palette while an unselected crop held focus, plus switching to a frame without regions. Viewport mode now participates in focus transfer, with the frame chooser as the no-region fallback. Both real keyboard guards fail when their respective handoffs are removed, and pass after restoration. The expanded fixture also exposed #3970; the unrelated `Frames (2)` heading assertion was removed rather than repinned.

#### Rejected

- Behavior lens, packaged second-frame coverage: **false as a slice blocker**. The plan requires actual second-frame focus, not duplication on every host; Chromium asserts the Flash frame's X input at lines 1706–1710. The reviewer withdrew the blocker.
- Proof lens, packaged second-frame coverage: **false as a slice blocker**, independently reported and withdrawn for the same concrete Chromium evidence. Packaged VS Code still proves source save/reopen and refusal authority.
- Proof lens, missing automatic native VS Code modes: **false as a new slice defect**. Both switches and their absence from the protected lane already exist at the pinned base; both real packaged modes passed manually. This remains an explicitly reported CI-coverage limitation.
- Proof lens, offline HTTP-cache masking: **false**. Removing only the stylesheet's shell allowlist entry made the exact offline assertion fail (`block` → `inline`); restoring it passed. The reviewer inspected the negative and positive logs and withdrew the finding.
- Proof lens, no real saving/conflict recovery assertion: **false as an established production defect or unmet per-state host requirement**. The shared snapshot-derived disabled state and the map's live enable/disable transition are covered; no separate stale flag was found. Add a real post-save inspection assertion to the existing browser journey without inventing a conflict workflow in this geometry-only slice.

### 2026-12-02 — native canvas-growth review

Quick review: **0 decision-needed, 4 patch findings resolved, 0 new deferrals, 0 rejected**. All four findings were verified as medium-severity patch items. Two independent reviewers approved code head `8d233d39e538263739f6587c34bc8c2b61dafa65` against `5233ed13a38ec28f120adf79110ce9e6eafb38bf`; each also reviewed the other's fix area. No remaining findings. This verdict covers canvas growth, not completion of #2322.

- [x] [Review][Patch] Capture both canvas tuples immutably and keep growth out of coalescing. Mutating either caller-owned tuple after Save previously changed Redo; reusing a coalescing key could bypass stale-baseline refusal. Separate negative cases failed before the fix and pass after it. [#3978](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3978), `packages/editor-model/src/artwork-source-document.ts:73`.
- [x] [Review][Patch] Validate both coordinates directly, not through the input array's `every` method. Sparse tuples previously passed the command guard, and a caller-owned method could change validation. Negative cases failed before direct-index validation and pass after it. [#3979](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3979), `packages/editor-model/src/artwork-source-document.ts:32`, `packages/native-data/src/artwork-source.ts:347`.
- [x] [Review][Patch] Bind each delayed acknowledgement to the exact draft identity. Scoped and global discard previously allowed an old response to rebase a fresh canvas or crop draft. Both regressions fail before the identity fix and pass afterward. Their first microtask-based tests were false green; the corrected tests await the real pending-edit hub before asserting. [#3976](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3976), [#3980](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3980), `packages/editor-ui/src/artwork-source-view.tsx:237`.
- [x] [Review][Patch] Prove that the exact grown VS Code editor frame detaches before reopening. Omitting Close now fails the guard. A basename-wide zero-tab assertion was itself incorrect because another matching tab remains; the final guard observes the captured frame instead. [#3977](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3977), [#3981](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3981), `tools/editor-vscode-test/native-artwork-source-proof.ts:376`.

The integration also corrected the browser proof's visible-control targets ([#3972](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3972)), a retained locator from an already closed VS Code frame ([#3973](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3973)), advancement before the previous delayed acknowledgement settled ([#3974](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3974)), and a no-shrink assertion masked by crop bounds ([#3975](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3975)). The separate pre-existing scalar-draft namespace issue #3971 remains open.

Rejected: none.

### Native artwork pixel-preview review

Two independent read-only reviews assessed code head `7c05c91ef4b441bc15b1005fddad476755ff0328` against freshly fetched base `6c1b232a7186bf5c89503b613a5faae32b6370ee` for [PR #3998](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3998).

| Lens | Verdict | Evidence and limit |
| --- | --- | --- |
| Contract/resource edge cases | Pass; no actionable findings | Independently inspected path identity, iterative cycles, bounded staging, decoder inflate bounds, exact composition and shared image roles. Static review; did not repeat test or mutation runs. |
| Shared UI/host verification gaps | Pass; no actionable findings | Inspected accepted-source propagation, draft isolation, request supersession, canvas presentation, registered commands, unsupported host behavior and pixel-sampling assertions. Compared generated wide/compact proof screenshots with the Connected Editor reference; did not rerun the browser or packaged host. |

Neither review closes the full #2322 story or adjudicates the separate pre-existing CLI race #3989. The concrete test runs and negative proofs are recorded below. Protected CI must pass before this preview PR merges.

### 2026-12-03 — Native visual region-authoring review

Code review complete: 0 decision-needed, 0 patch, 0 defer, 0 rejected. Both independent quick reviews passed at code head `2364e6cee47aeb39bb474a9369b980efeb519065` against base `441937e6320fe9912795456b65df768e9af0ae25`.

- Contract/model review inspected native insertion syntax, atomic refusal, source preservation, copied history input, stable identity and the generic VS Code codec route.
- UI/host review inspected gesture geometry, cancellation and command routing, delayed selection/draft handling, browser/packaged-host proof code and the actual wide/compact screenshots.
- These were read-only reviews, not additional test runs. Parent-run verification is recorded below. Protected CI still gates PR #4009, and the full #2322 story remains open.
- Rejected: none.


### 2026-12-03 — Managed tile preview review

Independent model/contract and UI/host reviews inspected implementation `b0ebdcd05e` (unchanged in `020a93eff`). Triage: 0 decision-needed, 17 patch groups, 0 deferred, 0 rejected. The owner has authorized autonomous fixes and delivery. The protected gate passed for the reviewed revision, but that does not discharge these findings or verify the forthcoming fixes.

- [x] [Review][Patch][high] #4019 A1/B1: A→B→A reuses old managed and ordinary previews while replacement reads remain pending (`native-geometry-view.tsx:198–284`). Request identity now differs from sample identity.
- [x] [Review][Patch][high] #4020 A2/B2: the navigation clamp clipped valid 4500/8192-pixel crops and displayed shape coordinates (`native-geometry-view.tsx:214–225,369–374`). Picture bounds and authored points remain exact.
- [x] [Review][Patch][high] #4021 B3: rounded canvas dimensions disagreed with SVG letterboxing and pointer inversion (`native-geometry-view.tsx:224–225,293–298,363–366`). Real integer mouse positions now agree with the browser's inverse SVG transform.
- [x] [Review][Patch][high] #4022 A3/A10: URI and dot-prefixed drive paths reached project I/O (`artwork-source-preview.ts:45–50,115–137,446–452`). Both public entry points reject them before I/O.
- [x] [Review][Patch][medium] #4023 A4: selecting a blank saved managed frame bypassed whole-source cycle/resource preflight (`artwork-source-preview.ts:126–158`). Only the separate accepted-text no-I/O shortcut remains.
- [x] [Review][Patch][medium] #4024 A5/B4: both public composition handoffs could return success after cancellation (`artwork-source-preview.ts:120,471–473`).
- [x] [Review][Patch][medium] #4025 A6/B5: cancellation tests passed with `controller.abort()` removed (`native-geometry-view.test.ts:418–473`). They now assert the superseded provider signal.
- [x] [Review][Patch][medium] #4026 A7: first-authored-cel coverage also passed for playback-first selection because both orders agreed (`native-geometry-view.test.ts:42–45,376–399`). Orders now differ.
- [x] [Review][Patch][medium] #4027 A8: ordinary tile/pack proofs passed with every raster discarded (`native-geometry-view.test.ts:206,322`; `native-geometry-proof.ts:30–58`). Unit and real-host proofs now assert known pixels.
- [x] [Review][Patch][medium] #4016 A9/B6: the packaged reopen assertion used the HTML-title selector for an SVG child title (`native-artwork-source-proof.ts:560–562`). The residual selector is corrected.
- [x] [Review][Patch][medium] #4028 A12: digest coverage did not establish preflight order (`artwork-source-preview.test.ts:492–505`). A malformed, wrong-digest payload now requires digest refusal before PNG inspection.
- [x] [Review][Patch][medium] #4029 A13: managed-root tests passed when root bytes were omitted from aggregate YAML accounting (`artwork-source-preview.ts:142,165–170`). Exact remaining allowance and one-byte overflow are covered.
- [x] [Review][Patch][medium] #4030 A17: requested-frame proofs used only the first source frame (`artwork-source-preview.test.ts:380–422`; browser journey). A later frame now has distinct pixels and a distinct rectangle.
- [x] [Review][Patch][medium] #4031 A18: stale-result checks could finish before the superseded result arrived (`native-geometry-view.test.ts:443–445,469–473`). They now drain a distinguishable obsolete terminal outcome.
- [x] [Review][Patch][medium] #4032 A19/B7: geometry-only redraws recopied and reuploaded unchanged crop pixels (`native-geometry-view.tsx:286–300`). Prepared surfaces and the owned pixel buffer are reused.
- [x] [Review][Patch][medium] #4033 B8: null main/staging canvas contexts silently left a managed frame without pixels (`native-geometry-view.tsx:201–206,286–298`). Rendering refusal is explicit and geometry stays usable.
- [x] [Review][Patch][low] #4034 A11/A20: mutable JavaScript callers could change the sample tuple or project across I/O (`artwork-source-preview.ts:443–471`). Scalar/reference capture keeps one request identity.

Repeated confirmations retain the same verdict as their corresponding group. No findings were discarded. Independent model and UI follow-up reviews confirmed the fixes below; the final adaptive-grid counterexample was corrected and perturbation-proven.

Follow-up review identified seven further patch groups; none require an owner decision:
- [x] [Review][Patch][medium] #4039: accepted-text composition retains its original cancellation signal through public return when the caller reuses its options object.
- [x] [Review][Patch][medium] #4040: root and dependency extension checks use ASCII-only folding, not Unicode lowercase.
- [x] [Review][Patch][medium] #4041: mutable-request tests assert the original project and signal on bounded reads as well as listings.
- [x] [Review][Patch][medium] #4046: navigation overhang limits are picture-relative, keeping geometry immediately beyond an 8192-pixel crop visible.
- [x] [Review][Patch][medium] #4047: a replacement request drops the obsolete crop reference. This is established by code inspection, not a heap measurement.
- [x] [Review][Patch][medium] #4048: the wide browser proof asserts an opaque marker at x=8160, beyond the old clipping limit.
- [x] [Review][Patch][medium] #4049: a valid 65536-pixel pack anchor exercises adaptive grid fallback and fails with fixed 512-pixel spacing.
- [x] [Review][Patch][medium] #4050: null-picture assertions compare a boolean predicate rather than formatting a large DOM object on failure; the managed ABA perturbation now reports its assertion promptly.

### 2026-12-04 — Native pixel implementation review

Four independent lenses reviewed the docs-first contract and native implementation against `27af682c4bbaa5b067d15cda2cc9d58a16e511b6`; the final pre-PR fetch still found that exact `origin/main`. All findings below are repaired. Independent model and surface re-reviews report correct, with no remaining actionable findings; protected CI and merge remain pending. `B` names blind-review findings, `E` edge findings, `G` verification gaps, `GO` that lens's other findings, and `I` intent divergences. Duplicate reports retain their original identifiers below.

- [x] [Review][Patch] Fit actual changed cel extent without charging untouched selection space — #4281 (B1, GO4).
- [x] [Review][Patch] Compose accepted working cels in same-source recipe dependency frames — #4282 (B2, GO5).
- [x] [Review][Patch] Validate required PNG decodability before structural layer/effect acceptance — #4283 (B3).
- [x] [Review][Patch] Match zero-alpha pixels consistently in Fill/Replace while preserving untouched hidden RGB — #4284 (B4, E2).
- [x] [Review][Patch] Verify and preserve exact mapped sparse scroll/skew coverage — #4285 (B5).
- [x] [Review][Patch] Bound sparse transform work to selected coverage rather than bounding area times rectangle count — #4286 (B6).
- [x] [Review][Patch] Show staged effects in the active Cel or Composite projection — #4287 (B7).
- [x] [Review][Patch] Provide compatible Overlay source geometry for exact multi-cell destinations — #4288 (B8).
- [x] [Review][Patch] Hide old picture and basis while a new frame/layer/projection loads — #4289 (B9, GO2, I4).
- [x] [Review][Patch] Capture pointer gestures and settle outside release without abandoned strokes — #4290 (B10, E1, GO3).
- [x] [Review][Patch] Provide explicit registered rectangular drag selection without painting — #4291 (B11).
- [x] [Review][Patch] Honor the entered numeric endpoint and assert the next pixel remains untouched — #4292 (B12, I3).
- [x] [Review][Patch] Require an explicit Move or Copy tool for destination application — #4293 (B13).
- [x] [Review][Patch] Keep crop mutations in the active Named regions command scope — #4294 (B14).
- [x] [Review][Patch] Preserve no-pixel-port crop opening and migrate existing browser/packaged callers — #4295 (B15, GO1, I2).
- [x] [Review][Patch] Exercise actual native artwork split panes and view remounts — #4296 (G1, I3).
- [x] [Review][Patch] Prove pending-cel opacity and transparent final-patch composition — #4297 (G2).
- [x] [Review][Patch] Prove a nonempty hidden effect original and stable Undo/Redo identity — #4298 (G3).
- [x] [Review][Patch] Exercise close during pixel preparation and refused Save-on-close without losing the view — #4299 (G4).
- [x] [Review][Patch] Prove nonsquare staged quarter-turn coordinates and out-of-bounds Apply refusal — #4300 (G5).
- [x] [Review][Patch] Exercise successful registered paint-layer creation, target selection, history and manifest-only Save — #4301 (G6).
- [x] [Review][Patch] Preserve the selected frame/layer across modes and use the same frame for both views — #4302 (I1).
- [x] [Review][Patch] Provide numeric/keyboard exact-cell selection — #4303 (E3).
- [x] [Review][Patch] Use an actually selected cell for scope-origin and numeric fill seeds — #4304 (E4).
- [x] [Review][Patch] Prove a native stroke across the 31/32 seam with one Undo — #4305 (I3).
- [x] [Review][Patch] Finish the compact overview/collapsible selection rail and registered zoom/grid surface — #4279, #4280 (I1, I3).

Earlier implementation repairs and final follow-up adjudication:

- [x] #4247–#4249: effective cel bounds, rectangular transform footprints and filesystem-free paint versus structural closure were clarified before code, then exercised with tiny native fixtures.
- [x] #4250–#4257: private restored/gesture models and mutable resource inventories stay out of public history; immutable pixel summaries, the ordinary constructor, conflict refusal and charged prefix retirement are covered by the history and lifecycle proofs.
- [x] #4258–#4271, #4275: registered gestures, aligned canvas/overlays, exact empty scopes, current revisions, geometric previews, growth capture, effect invalidation, stable frame/layer context, source-preserving flow/JSON insertion and compact tools are implemented and reviewed.
- [x] #4272–#4274, #4276–#4278: browser proofs use the actual Save surface, selected colors, accessible control roles and exact selected effect scope.
- [x] #4306–#4307: bounded real-browser fast-test exceptions are recorded beside the journeys; stale-preview assertions compare a boolean rather than trying to format a large DOM graph.
- [x] #4308–#4311, #4316: crop reopen explicitly selects Named regions; status and close controls use their actual semantic surfaces; refusal evidence matches the receiving host. Packaged VS Code retains TextDocument authority and no pixel port.
- [x] #4312–#4313: native artwork owns its contextual inspector, without the unrelated host tileset sidebar. Browser-generated per-instance IDs remain unique across separately mounted Preact roots.
- [x] #4314–#4315: shadow blockers are explicitly local to each selected rectangle and bounded by every selected rectangle; Select cannot submit a drawing operation at scope origin.
- [x] #4317–#4319: effects share changed-pixel extent finalization, Overlay validates its source scope before dereferencing it, and transformed destination spans are capped at the actual allocation site. The corrected scaled allocation witness, not the withdrawn large coordinate construction, is the numeric evidence.
- [x] #4320: the off-origin shadow preview proof samples its actual 4×4 fixture, preserving exact shade, Apply, Undo and outside-scope assertions.

The intent audit distinguishes the supported legacy save/reopen/two-board journey from native accepted-but-unpublishable pixels. That is the explicit #3858 boundary, not permission to omit native editing. VS Code's #3742 limitation likewise preserves its existing manifest/crop tools. Full Epic 30.3 host navigation remains outside this ticket.

## Verification

- Focused editor-model tests, browser-test typecheck, real Chromium and VS Code Web sheet journeys, and the shared runner harness with saved assets. Inspect the actual UI beside the Connected Editor mock. Use protected CI and independent exact-head review before merge.

- Final restored source: scoped editor-ui/host-web/runner-web/host-vscode builds, UI/model/browser test typechecks, changed TypeScript/build-script lint, and the command-control audit passed. The audit reports 256 existing own-action controls in 41 files; no allowance was added.
- Six focused unit files passed **52 tests**, each below one second. All twelve new cases also ran individually below one second.
- **Five real Chromium journeys passed**, including offline CSS, actual Tab/Enter/Space behavior, disjoint-region and frame-change focus, clipping and pointer hit tests, forced-color hover and overlapping outlines, exact palette Save, unchanged PNG payloads, checkpoint-free navigation, save/reopen, draft refusals, and narrow inspector visibility.
- Both packaged VS Code Web modes passed: native source TextDocument routing, actual layout, save/reopen, source-and-payload checkpoint restore, refused writes, and checkpoint-write refusal. These modes were run manually; this slice does not claim new CI enrollment.
- Wide (1600 × 1000), compact (560 × 1000), focused compact inspector, and forced-color screenshots were inspected. The tracked Connected Editor ZIP was opened from a temporary extraction and its Tileset workspace compared with the navigator/map/inspector hierarchy.
- Failure sensitivity: first-frame-only geometry, stale selection fallback, raw hyphenated command IDs, ignored disabled state, missing ancestor scopes, HTML-only focus restoration, quadratic registry work, missing offline CSS, wrong-frame inspection, bypassed draft refusals, and broken packaged CSS each failed their behavior assertions before restoration. Further deliberate breaks failed the live-registry action, disjoint selection focus, letterbox hit, painted keyboard-focus, forced-color hover, and unselected-outline guards. Every mutation was restored before the final passing runs.

### Native canvas-growth verification

- Final unperturbed builds for editor-ui, host-web, runner-web and host-vscode, native-data/model/UI/browser test typechecks, nine changed TypeScript files' lint, and the command-control audit passed. The audit remains at 256 own-action controls in 41 files; no allowance was added.
- Four focused unit files passed **46 tests**, each below one second. All fourteen new cases also ran individually below one second. Coverage includes both borrowed tuple mutations, separate Undo entries despite a reused coalescing key, stale/invalid/boundary refusal without partial edits, newer same-axis/cross-axis input, both discard routes, snapshot-before-ack ordering, and readonly/conflict/save gates.
- **Six real Chromium journeys passed**, including the new native-growth journey. Draft dimensions leave accepted geometry and disk unchanged; Grow, Undo/Redo, scoped discard, save and reopen preserve exact source and payload bytes. Wide (1600 × 1000) and compact (560 × 1000) screenshots were inspected against the Connected Editor reference: canvas controls remain in the adjacent source inspector, beside the central map, with no pretend pixel preview.
- Both packaged VS Code Web modes passed after the exact-frame close assertion was corrected: native source TextDocument routing, growth, native Undo/Redo, actual close/reopen, source-and-payload checkpoint restore, refused writes, and checkpoint-write refusal. No new CI enrollment is claimed.
- Negative proofs failed when the no-shrink guard, expected-canvas guard, newer-draft revision guard, or actual webview Close action was removed. The first three failed their behavior assertions; the last failed the exact-frame detachment assertion before reopen. All perturbations were restored before the final passing runs.

### Native read-only artwork preview verification

- Shared UI, browser host, runner, VS Code host and native CLI builds; UI/browser test typechecks; changed TypeScript lint; and the command-control audit passed. The audit remains at 256 existing own-action controls in 41 files.
- Final integrated focused tests passed **81 cases**, each below one second. The model worker also passed the native reader and extracted image-inspection/CLI caller tests. Tiny configurable internal byte-budget tests prove exact aggregate fit, remaining allowance, per-file refusal and canonical-path accounting without production-sized allocations.
- **Seven real Chromium native-artwork journeys passed.** The new pixel journey proves authored roof pixels, exact low-alpha composition, frame changes, unapplied-versus-accepted source edits, managed recipe pixels, source save/reopen, unchanged PNG payloads and failure/recovery on external dependency refresh. It passed again after adding its explicit 20-second permanent browser-boundary exception; observed duration was 2.0 seconds.
- The packaged VS Code Web source proof passed: unsupported bounded image reads show an honest reason and no fabricated canvas, while native TextDocument editing, source-and-payload checkpoint restore, exact save/reopen and refused writes remain intact.
- Wide (1600 × 1000) and compact (560 × 1000) real-pixel screenshots were inspected against the Connected Editor Tileset workspace. The wide surface keeps a compact overview and named-region navigator beside the dominant artwork canvas and adjacent source inspector. The existing outer workbench's context-panel/layout work remains with Epic 30.3, not hidden in this preview slice.
- Deliberate breaks failed exact composition, signed clipping, layer visibility/order, managed recipes, collision/link/cycle/missing-reference checks, UTF-8 refusal, cancellation, aggregate limits, input-free behavior, pre-decode PNG validation, frame/source supersession, Refresh invalidation, project forwarding and mixed-role image reuse. All were restored before the reported passing checks. Integration defects #3990, #3991, #3993, #3994 and #3996 are fixed in this slice; the separate pre-existing CLI aggregate-read race is tracked by #3989 and remains open.
- Independent contract/resource and UI/host reviews passed at code head `7c05c91ef4b441bc15b1005fddad476755ff0328`; protected CI is still pending for PR #3998. The full #2322 ticket stays open: visual region creation/manipulation and reference-preserving native brushes are the next slices; only new managed-payload publication is deferred to Epic 15.
- Preview closure: [PR #3998](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3998) merged on 2026-12-03 at `441937e6320fe9912795456b65df768e9af0ae25` after the aggregate `gate` passed in [CI run 47138636607](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47138636607). The clean preview checkout was removed after verifying its head is in `origin/main`; generated wide/compact proof images were retained outside the checkout. The next region-authoring checkout remains isolated and active.

### Native visual region-authoring verification

- Focused native-data/model/UI tests passed 72/72; every new unit case stayed below one second. Source-writer coverage includes trailing-comma flow syntax, non-default and indentless block styles, JSON, CRLF, end-of-file insertion, stable/retired IDs and atomic refusal. Negative checks caught borrowed command tuples, broken flow insertion and absolute-position resize logic before restoration.
- Shared UI and browser/runner/VS Code host builds, UI/browser test typechecks and changed TypeScript lint passed. The command-control audit retained its existing 256-control/41-file baseline; ticket-store validation and provenance checks passed.
- Eight real Chromium native-artwork journeys passed. The new journey exercised inclusive drawing, direct drag, actual corner targets, no-op and cancelled gestures, separate Undo/Redo entries, fresh identities after Undo, untouched drafts/payloads, save/reopen and one-pixel crops. The pre-existing overlapping/forced-color and keyboard proofs remain active; keyboard reachability no longer pins incidental toolbar tab counts.
- The packaged VS Code proof passed through native creation, TextDocument Undo/Redo, save/reopen, unrelated source/payload preservation, checkpoint recovery and refused writes. It uses the numeric/whole-canvas creation route without pretending unsupported pixel dependencies can be previewed.
- Parent inspected the generated wide and compact surfaces: visible artwork remains central, overview/region selection stays beside it at wide sizes, crop editing remains in the inspector, and responsive scrolling preserves access at compact sizes. Resize targets are actual 24-CSS-pixel fill hit areas with separate 8-pixel marks, not zero-height paths or invisible scaled strokes.
- Review/integration defects are tracked in #4000 and #4002–#4008 and fixed in this slice. #3989 remains an unrelated pre-existing CLI race; #4001 tracks the next native-brush preview integration gap. Exact-head independent reviews passed; protected CI is still required before merging this slice. #2322 stays open for reference-preserving artwork-to-tile-to-scene brushes.

### Managed native tile preview verification

- Focused production builds, model/UI/browser/packaged-proof typechecks and changed TypeScript lint passed. Five model/UI test files passed 70 cases, each below one second; the exact 4 MiB boundary case took about 201 ms.
- Three real Chromium journeys passed: managed crop/refresh/refusal/later-frame pixels, full-width and letterboxed geometry, and ordinary tile/pack source editing with actual raster assertions. Wide and compact images were inspected beside the Connected Editor artwork workspace. The empty legacy tileset sidebar and outer contextual-inspector layout still belong to the connected-shell work; this prerequisite does not claim that visual cutover.
- Packaged VS Code artwork-source and native-scene modes passed, including unsupported bounded-preview messaging, managed geometry save/reopen, ordinary raster pixels, reusable geometry, and scene rebuilds.
- Twenty isolated load-time perturbations proved the model/UI guards, including both public cancellation handoffs, request snapshots, exact YAML accounting, source-frame selection, ABA/late results, first-authored-cel choice, ordinary pixels, staging reuse, unavailable canvases, overhang and adaptive grids. Real-browser perturbations separately proved far-edge pixels, canvas letterboxing and pointer inversion. Every temporary mutation was restored. These establish the named guards, not blanket mutation coverage.
- A first pointer fixture landed on integer mouse positions where both transforms rounded identically. The final fixture selects real integer positions that distinguish SVG meet from stretching; restoring the faulty transform fails with authored Y=2 instead of 1. The digest proof establishes refusal precedence; no separate decoder-call instrumentation or heap-release measurement is claimed.
- PR #4017 merged at `9f71e03213e92dfef245f62415b8689fdfbacdd1` after protected CI run `47200743046` attempt 2 passed. The unchanged board-object timeout from attempt 1 is tracked separately in #4054; a passing retry is not a fix. #2322 remains open for reference-preserving artwork-to-tile-to-scene brush integration.

### Native region brush closing evidence

- The focused 28-file integration join passed **332 tests** in 4.27 seconds, covering native geometry/comments, stable references, creation-only retry, ownership/input changes, receipts, history, host authorization and command routing. Subsequent proof-only corrections passed 57 recovery cases; realistic owner fixtures and player assets passed six cases. The final host dependency-boundary repair passed its build/typecheck, lint and three owner cases. Individual unit cases remain below one second.
- The final three Chromium journeys passed in **22.9 seconds**: native brush creation/stamping/reopen, visible saved-revision checkpoint failure, and new-project creation with independent raw checkpoint replay. The brush journey took 9.4 seconds and covers unchanged original PNGs, moved crops, two scenes, palette/target remapping, actual Play, safe Retry and uncertain-target refusal. Four affected existing artwork journeys also passed earlier.
- Normal production bundles passed three real packaged VS Code Web journeys: new-project creation/automatic open with raw checkpoint replay; native-brush refusal and accepted geometry reload; and Play from a declared loose `Quest/main` game with a neighboring game present. The latter reaches the shared player's actual board state. Existing native-scene, role-refresh, board-import and geometry callers passed earlier. The build runner emitted a workspace dependency-install warning but executed both build scripts; all three packaged proofs completed successfully.
- The real ownerless browser-host mount resolves its owner through the workbench's declared-layout path: native brush controls are absent and ordinary Preview remains available. It does not claim that the folder picker opens a project with no main file. Host readiness waits for the observed render/model result, not a fixed number of event-loop turns (#4205).
- Independent model, UI and host closure reviewers found no remaining scoped production findings. The latter two inspected actual wide/compact/browser and packaged-host captures, distinguishing their static review from the parent-run checks. The review and final protected-CI revision are recorded on the delivery PR.
- Visual comparison with the Connected Editor artwork tab retains a compact crop/brush rail, central canvas and separate source inspector. At 560 px, the existing outer docks are collapsed and the rail stacks without horizontal overflow; the preview and action remain reachable. The old outer tileset dock and full connected-shell navigation remain Epic 30.3 work.
- This completes the reference-preserving native brush slice, **not #2322**. Native pixel selection/drawing/editing and its remaining acceptance still need delivery; only new managed-PNG publication and the corresponding durable reopen proof belong to Epic 15/#3858.
- The final browser fixture repair (#4246) declares its intended `Game` owner with `Game/Main/example.gam`, preserving all existing assertions. All three affected real-browser journeys, browser test TypeScript and scoped lint passed. Protected CI `47333054419` subsequently passed, including mobile; the earlier Android provenance closure remains tracked by #3928 and is not claimed fixed.

#### Failure-sensitive verification

Final checks include scoped production/test typechecks, changed-file lint, dependency graph (1,435 modules and 7,062 dependencies), licences (18 production/405 total packages), provenance (2,140 files) and the unchanged command-control audit (256 existing own-action controls in 41 files). No guardrail allowance was added.

| Evidence | Deliberate regression and observed failure | Restored result |
| --- | --- | --- |
| Model/native-data | Wrong source/frame geometry, encoder admission, creation claims, active authority, slot identity, scene edits and source-preserving YAML edits fail their targeted assertions. Valid non-2D and YAML-anchor fixtures reach the intended guards; the retained comment's own CRLF ending is checked. | The earlier 59 scoped cases and later ownership/preview repairs are covered by the 332-case integration join. |
| Recovery and host lifecycle | Reversing lock order or removing either publication lock fails the ordered-write assertion. A separate reentrant scene-lock mutation reproduces the genuine configured 2-second deadlock. Dirty cancellation and loose-scene chooser mutations fail their terminal-result/absence assertions, not DOM formatting or fixture stalls. | 57 recovery cases passed after the final proof fixes. The frozen 75-probe inventory records 68 assertion reds, one genuine deadlock and six surviving isolated mutations. The narrower dirty-predicate claim remains open in #4236. |
| UI creation and placement | Pending-draft, source-revision, floor, anchor, ABA, selection and receipt mutations fail. Swapping `.tkrtst` and `.tst` roles fails the planned-creation-list assertion. Suppressing a completed host receipt's delayed acknowledgement fails the visible-result assertion; the fixture completes the host result before cancellation and delays only delivery. | Correctly typed receipt and plan cases passed individually in 78.4/8.6 ms; all affected cases pass in the final join. |
| Real browser | Shifting the accepted stamp anchor one column fails the exact first-cell native-tile assertion at `editor-artwork.spec.ts:3663`. | Final brush, checkpoint-failure and new-project journeys passed; wide and compact captures inspected against the Connected Editor hierarchy. |
| Packaged VS Code and player | Strict UTF-8/Main decoding controls fail their intended refusals. Seven further controls cover the six new player/owner tests: scoped/root asset resolution, declared ownership, lowercase Main, ordinary Main files, I/O errors and case collisions. | Six new unit cases passed, followed by three owner cases after the dependency repair; real packaged wizard, brush and loose-scene Play journeys passed. |

Proof corrections are tracked in #4208–#4219 and #4242–#4244. CI/caller and loose-project repairs in #4221–#4225, #4227–#4229, #4231–#4235, #4237–#4241 and #4245 preserve strict declared ownership, checkpoint dependency history and actual Play. #4226 was rejected rather than implemented. Per-test ledgers distinguish behavior mutations, redundant guards, historical controls and inconclusive probes; none is blanket guard coverage. #2322 stays open for native pixel editing, and #4236 stays open for its narrower proof gap. New findings are cross-linked because GitHub limits #2322 to 100 native sub-issues.

## Native pixel editing continuation

Contract-first continuation from merged PR #4220 (`27af682c4bbaa5b067d15cda2cc9d58a16e511b6`), in the isolated `feat/2322-native-pixel-editing` worktree. The [native pixel editing contract](../../../docs/editor-features.md#native-artwork-pixel-editing) specifies browser editing and honest unsupported-publication refusal without changing the [native wire format](../../../docs/spec/formats/native-artwork-source.md#stamp-path-identity-and-records). Frozen intent and the four overall acceptance items above remain unchanged.

- [x] Commit the clarified editor behavior and concrete shared interfaces before implementation (G7). Keep the #3742 TextDocument and #3858 immutable-publication boundaries.
- [x] Extend the existing BinaryDocument history with opt-in private resource admission and separate public history projection. Keep legacy command types and behavior. Public records must not expose private restored/gesture models or pixel buffers; old snapshots must not retain abandoned pixel storage. Admit before capture, charge the full retained redo tail and preparation overlap, and release only storage actually dropped. Refusals preserve redo; restore and prefix retirement must not lose live resource charges.
- [x] Implement bounded native cel operations in the ordinary artwork model, with stable target IDs, revision checks, signed offsets, preserved hidden RGB/overhang, private captured results, one-step Undo/Redo and no full-frame pointer-move copies. Reuse drawing, transforms, overlap and effect arithmetic. Add paint layers through source-preserving metadata; make effect output and a hidden editable original one atomic command.
- [x] Compose pending cels before layer opacity and final patches, including cels absent from YAML. Preflight the complete effective closure before structural insertion. A first input-free stroke and its preview remain filesystem-free. Metadata/growth/view changes retain accepted pixels; stale preparation and no-ops create no edit.
- [x] Integrate the Frame → Layer target and Pixels/Named regions modes into the shared Connected Editor artwork hierarchy. Register pointer, keyboard, numeric, selection, view and effect actions. Emit one DocumentEdited per accepted result, including delayed acknowledgement after a view switch; preserve ordinary focus, pending-edit, second-view and remount behavior.
- [x] Refuse serialization/save/checkpoint/conflict replacement of an unpublishable mixed revision through existing path-specific reports, including after awaited history writes. Preserve explicit Revert, dirty-close/unload behavior and the ordinary document instance. Keep VS Code manifest-only at the receiving authority.
- [ ] Complete the frozen and clarified edge-case set, including the bottom repeat/neighbor preview and proof it never dirties the source. The implemented native-pixel and legacy-sheet paths, scoped regressions, independent reviews and protected code CI passed; the neighbor-preview requirement remains open below.

Implementation resource limits initially target 64 MiB of distinct retained verified base buffers, 64 MiB of retained changed-pixel buffers, 4,096 pixel commands and 65,536 captured spans. These are editor implementation limits, not new format limits. Account for backing allocations rather than small views; preparation and effect scratch have separate bounded reservations. A single per-document preparation/effect reservation prevents two views from allocating concurrent unaccounted scratch. Captured buffers are privately owned once; public readers copy rows into caller-owned storage.

History remains BinaryDocument's one stack. Separate its accepted command type from its public history-command type, with identity projection for existing kinds. Track shared backing-buffer identities with reference counts and per-record resource inventories so prefix retirement and divergent redo replacement cannot free a buffer still referenced by a retained command. This replaces a simple cumulative-byte proposal, which cannot safely account for shared effect originals or reused bases. Keep immutable public-record links and lazily materialize each snapshot's public edits; append/truncate private records without copying the complete prefix on every stroke.

Native edits can use bounded fixed-width horizontal replacement spans indexed independently of canvas row stride. Preserve unchanged channels and stored overhang within an affected span; storage padding is not authored coverage or cel extent. Omit a span when no byte changed. A persistent bounded-key index avoids copying all earlier spans for each accepted stroke. A 256-pixel span is an implementation choice, not a promise that every format-sized rectangle fits the span budget: `2049 × 8188` needs 73,692 such spans and may be refused whole. Every edit checks effective cel extent and newly materialized cel records, including the `[-8192, 0]` plus `[0, 0]` width-overflow case.

Only a buffer-free baseline may be promoted by charged artwork history retirement; the native codec must refuse writing a pixel-bearing model before BinaryDocument can promote it to its base. A preparation borrowing old buffers charges them until it settles even if Revert or branch replacement removes their history owners. Share immutable resource-inventory structures for effect originals rather than copying every earlier buffer descriptor into every effect record. No history, prepared-result or input cache may independently retain abandoned pixel buffers. Count temporary working arrays and shadow masks before invoking existing effect arithmetic.

Rectangular quarter-turns anchor at the selection's top-left, clear source-minus-transformed-destination and show the destination before Apply. Discontiguous cell selections preserve exact pixel coverage. Corner-cut and skew remain square-only rather than inventing rectangular arithmetic. Keep ordinary existing-target paint/preview filesystem-free for an input-free selected frame, while structural paint-layer/effect insertion still checks dependencies in other frames.

Independent model and UI/host contract reviews approved these clarifications before implementation. The three contract defects are tracked in #4247 (effective cel bounds), #4248 (transform footprint) and #4249 (filesystem-free versus structural closure checks); their runtime proofs remain required. No production behavior or tests are claimed by the contract review.

### Native pixel verification before protected CI

- Scoped model/UI/web/VS Code builds, model/UI/browser/packaged-proof typechecks and changed TypeScript lint pass. The registered-control audit remains at its existing 256 controls in 41 files; no allowance was added.
- The final focused model, native-data, shared UI and VS Code receiving-boundary join passes 244 tests. New ordinary unit cases remain below one second. The four real-native-pixel lifecycle cases cover History's final write gate, Save As/Save All refusal, explicit Revert confirmation and the awaited checkpoint gate.
- Nineteen relevant Chromium journeys passed: twelve native pixel journeys plus the existing crop, growth, brush, preview and board-object callers. After request-isolated browser perturbations, all twelve pixel journeys passed again. The packaged VS Code native-source proof passes source/payload checkpoint recovery, exact save/reopen and refused writes, while asserting that Pixels stays unavailable.
- Wide and 560px actual surfaces were inspected beside the Connected Editor reference. The canvas stays central, the overview/selection rail is adjacent or below it, tools stay compact, and the source inspector remains contextual without a second host tileset rail.
- Thirteen model perturbations fail at their guarded behavior: twelve assertion failures and the expected malformed-scope `TypeError` when validation order is reversed. A separate scaled transform permits exactly four changed spans under a four-span cap, refuses before the fourth allocation under a three-span cap, and fails its allocation assertion when the guard is removed. These scale the real algorithm, not a 64 MiB test allocation.
- Twenty UI controls produced eighteen intended assertion failures. Removing either stale-preview defense alone stays green because the other independently suffices; removing both fails. Those two surviving controls are not claimed as isolated guard coverage.
- Sixteen real-browser perturbations fail their intended assertions: seam clipping, pending-close ordering, mode-unmount acceptance, split picker, rectangular rotation footprint, new-layer targeting, numeric endpoint, selected-cell origin, zoom, grid, stale frame picture, outside release, shadow bounds and coordinate frame, Select availability, and duplicate host inspector.
- Ticket acceptance has been audited at the merged revision below. This does not publish new managed PNGs or enable VS Code pixel editing; #3858 and #3742 remain separately owned.

### Merged-revision acceptance closure

Audit revision: `e85ae88e794c8689927efb8a228dab55b13aff4f`, merge commit for PR #4321.

| Acceptance clause | Running test at the audited revision | Direct evidence |
|---|---|---|
| Draw continuously across cell boundaries | `tools/browser/tests/editor-artwork.spec.ts:2445` and `:4259` | The saved legacy sheet reads exact pixels on both sides of the 31/32 seam; a single Undo and Redo restore/reapply the whole cross-cell stroke. The native pixel canvas independently asserts seam pixels, untouched neighbors and one Undo/Redo. |
| Move and transform a selected region | `tools/browser/tests/editor-artwork.spec.ts:2584` and `:4419`; `packages/editor-model/test/artwork-source-pixel.test.ts:125` | Selected-cell mirror and move assert exact source/destination pixels and Undo; native rectangular transforms assert bounded exact pixel operations, and the browser checks the nonsquare destination and out-of-bounds refusal. |
| Reuse one brush on two boards without copying artwork | `tools/browser/tests/editor-artwork.spec.ts:2445` | The same saved `ridge.tbm` stamps both boards; saved board files retain only the original `art.tst1`/`art.tst2` references, and the runner renders expected pixels from those saved bytes. |
| Grow the sheet without renumbering existing references | `tools/browser/tests/editor-artwork.spec.ts:2641` and `:1995` | Growth appends slots, keeps both prior board byte arrays and brush bytes unchanged, preserves native payload names, and retains exact rendered pixels. |
| Save/reopen and check exact supported pixels | `tools/browser/tests/editor-artwork.spec.ts:2564` and `:2577`; packaged `TKR_VSCODE_SHEET_PROOF=1` | The sheet closes/reopens with exact stroke pixels and untouched source pixels; packaged VS Code verifies exact saved legacy TST pixels, in-place growth and Project recovery. |
| Preserve one-stroke Undo and unchanged references | `tools/browser/tests/editor-artwork.spec.ts:2554`, `:2564`, `:2625` and `:2658`; packaged sheet proof | One Undo/Redo spans the stroke; both board files remain byte-identical after source growth, and runner frames rendered from saved bytes match expected tile pixels. |
| Keep native pixel edits honest and the Connected Editor hierarchy | `tools/browser/tests/editor-artwork.spec.ts:1995`, `:2775`, `:4069`, `:4208`, `:4259`; packaged `TKR_VSCODE_NATIVE_ARTWORK_SOURCE_PROOF=1` | Browser tests exercise canvas growth, region gestures, accepted native pixels, refusal and lifecycle behavior; the native-source host proof verifies TextDocument authority, save/reopen and explicit refused writes. Wide and 560px actual surfaces were inspected against the Connected Editor artwork workspace. |

At `e85ae88`, the focused `node --test` join over `artwork-source-pixel.test.ts`, `native-region-brush.test.ts`, `native-region-brush-create.test.ts`, `kind-conformance.test.ts`, and `artwork-pixel-editor.test.ts` passed **128/128** (1.29 s). Seven targeted Chromium journeys passed **7/7** (4 tests in 26.2 s; 3 in 13.0 s), including sheet close/reopen with exact stroke pixels. The two packaged VS Code Web proofs passed: native source TextDocument/checkpoint/save-refusal, and legacy sheet exact saved bytes, in-place growth and Project recovery after closing the tab. The PR's protected CI run [47439088873](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47439088873) passed all jobs at reviewed PR head `53c83938deb2d5907e01aa6d2783ef803cae1e4c`; PR #4321 merged at the audited revision above.

**Not claimed:** accepted native pixel edits are not durably published as new managed PNGs; Save/checkpoint refusal preserves the dirty working copy. That publication and reopen contract remains #3858. Native pixel editing in VS Code remains #3742, with its TextDocument authority preserved. The full Epic 30.3 shell/navigation remains outside #2322.

## Completed repeat/neighbor preview requirement

At the earlier audited merge, the frozen **Always** boundary's neighbour preview and the [Connected Editors artwork experience](../ux-connected-editors/EXPERIENCE.md#board-art-and-motion) bottom repeat/neighbor preview were unmet. PR #4339 completes that view-only surface at merge `4f9590b0cc11a996eb2f7b2a62e451e0736b2220`, after independent review and protected CI. This is separate from #3858 and #3742; it does not complete Epic 30.3 shell/navigation.

### Repeat/neighbor preview continuation

The corrected build invocation resumed this plan with scoped ticket `13.23`; store validation and stock identity agree. The behavior contract is committed at `ea293784b7c013fa7c6aee479a3910ca61a89512` before code, in [read-only seam previews](../../../docs/editor-features.md#read-only-repeat-and-neighbor-preview). The original baseline and frozen intent remain unchanged.

- [x] Add `packages/editor-ui/src/artwork-repeat-preview.tsx`: a shared, command-scoped Repeat/Source neighbors panel. Reuse accepted canvases or existing accepted pixel buffers; draw at most nine clipped images or sample at most 288 × 288 presentation pixels. Never read canvas pixels back, duplicate a source frame, compose dependencies or mutate a document.
- [x] Integrate the panel below legacy tile/sheet canvases and native pixel/region-map canvases. Use selected scope/crop, clear unavailable or obsolete sources, and label multi-cell bounding context without expanding editing coverage.
- [x] Verify exact repeated and adjacent pixels, transparent sheet edges, nonsquare/bounded output, clean and dirty revisions, retained Redo, accepted edits/Undo refresh, and loading/frame changes. Cover component geometry, actual document callers and Chromium host behavior; inspect wide/560px screenshots.
- [x] Obtain independent review and required CI: reviewed head `d9fa4c7b8ab59bf347a5c38d87456e94d0895af9`, protected run `47478309009`, merged PR #4339. #2322's acceptance is complete; its prerequisite gate for #1730 is released.

Integration ownership: the parent owns the shared component, shared CSS, component tests and real browser proof. Independent legacy and native integrations own only their respective view files and existing unit tests. No checks run while these edits are in flight.

Verification at implementation `b5c19e6c6a`: the scoped editor-ui build, UI/browser test typechecks and changed-file ESLint pass; 82 focused component/caller tests pass (all new unit cases below one second). The legacy sheet/two-board journey and native repeat/history journey both pass in Chromium (4.7 s and 2.6 s). The native journey checks unchanged saved bytes, clean/dirty state, exact repeat/neighbor pixels and retained Redo. The legacy journey also checks that a provisional stroke never appears in the accepted seam preview. Wide/560px screenshots were inspected; tiny crops are enlarged for readability without increasing backing-buffer work.

An isolated negative-control copy omitted the Source neighbors activation: the accepted-buffer test failed with red pixels where transparent exterior context was required. The throwaway copy was deleted; production files were not perturbed. This proves that assertion distinguishes Repeat from Source neighbors, not every individual stale-preview guard.

Continuation review is against the current-main slice base above; the original frozen baseline and prior merged acceptance evidence remain intact. Main was merged without source conflicts before review.

### Review triage — preview continuation at acb748f969de98a0177edb73eae6b0d46c6dd966

Four independent read-only lenses examined the implementation against base `1cf071f79addfb1657ea6d71099c15ae0b23f59c`. Each finding is classified below before duplicate consolidation. Corrections remain subject to focused checks, rereview and CI; this table is not closure evidence.

| Lens / finding | Classification | Disposition |
| --- | --- | --- |
| Intent I1: Named regions preview is not at the bottom | medium / patch | #4352: move below the map and actions, spanning both columns; CI also observed intercepted controls. |
| Intent I2: null source displays blank canvas | medium / patch | #4353: explicit unavailable state, stale-content clearing and recovery proof. |
| Intent I3: Tile mode cannot show adjacent sheet cells | false positive | Tile mode's source is an isolated tile. Source neighbors outside that source are transparent; adjacent sheet cells are available in Sheet mode. No board-neighbor simulation is promised. |
| Intent I4: board-placement neighbors absent | false positive | The frozen `read-only-repeat-and-neighbor-preview` contract explicitly distinguishes source context from board placements. Existing two-board brush proof remains separate. |
| Intent I5: specification subsection placement | low / no change | The explicit four-surface contract is readable and normative at its existing anchor; moving it does not fix a behavior defect and would churn citations. |
| Intent I6: unit refresh assertion observes the loader, not seam pixels | medium / verification gap | Real Pixels browser proof already checks accepted pixels and Undo/Redo. Named-region seam geometry was not proved; #4357 adds actual geometry/pixel assertions. |
| Intent I7: every render repaints the preview | medium / patch | #4351: share Blind B3 correction and deterministic no-work assertions. |
| Intent I8: empty source says Tile 0 | low / patch | #4354: omit the nonexistent tile preview; zero-tile fixture proof. |
| Proof P1: Named-region geometry unobserved | medium / verification gap | #4357: replace the label-only mock test with real browser off-origin crop pixels and palette actions. Existing frame geometry tests remain. |
| Proof P2: sheet selection and nonzero origin unobserved | medium / verification gap | #4358: exact pixels for cursor cell 1 and multi-cell selection. |
| Proof P3: native pixel off-origin crop unobserved | medium / verification gap | #4359: exact pixels after moving the selected rectangle to (1,1). |
| Proof P4: selected tile source unobserved | medium / verification gap | #4360: select a distinct tile, assert its unique pixel and absence of the old tile's pixel. |
| Edge E1: hidden preview shadows palette commands | high / patch | #4350: mount preview command scopes only for the active native mode; real palette proofs in both modes. |
| Edge E2: undefined transparency background token | low / patch | #4355: reuse the existing theme-aware checkerboard tokens. |
| Edge E3: mock globals can leak on setup/cleanup failure | medium / patch | #4356: remove the redundant global-mocking preview test; its label-only assertions are replaced by the stronger real-browser crop proof in #4357. |
| Blind B1: duplicate hidden command IDs | high / patch | Duplicate of Edge E1; #4350. |
| Blind B2: extreme-aspect preview becomes thin | false positive | Preserving source aspect ratio is intentional. Stretching a thin crop would misrepresent seams; bounded backing dimensions are already enforced. |
| Blind B3: allocation/resampling on pointer renders | medium / patch | #4351: accepted-source identity/version, geometry and mode invalidate; the bounded raster buffer is reused. |
| Blind B4: empty Tile 0 | low / patch | Duplicate of Intent I8; #4354. |
| Blind B5: Named-region seam only mocked | medium / verification gap | Duplicate of Proof P1; #4357. |

CI run `47474640963` also failed three existing legacy artwork focus/effect-layout journeys, tracked in #4361. The new tile preview is moved outside the effect-layout flex row; all failed journeys must pass without weakening their existing assertions. Named-region pointer interception is tracked in #4352. Required aggregate CI was red, so PR #4339 remains draft and #2322 remains open.

### Fix rereview — independent production and proof lenses

| Finding | Classification | Disposition |
| --- | --- | --- |
| Production: cached pixels are not repainted after canvas context restoration | medium / patch | #4362: invalidate on context loss/restoration; show unavailable during loss and repaint current accepted pixels on restoration. |
| Proof: Named regions fixture cannot catch hardcoding the first region | medium / verification gap | #4357: select a second differently shaped/color-valued region and assert both modes before returning to the first. |
| Proof: multi-cell sheet selection starts at zero | medium / verification gap | #4358: also select cells 1–2 and assert their unique markers and absence of cell 0's marker. |
| Proof: Pixels palette Repeat has no pixel postcondition | medium / verification gap | #4350: immediately assert the formerly transparent corner is pink again. |
| Proof: same-source recovery only checks visibility | medium / verification gap | #4353: assert clearing and clipped source redraw when the same source/version returns. |

Independent production rereview found no additional accepted-source cache, hidden palette, buffer reuse or bottom-layout defects. Two isolated compiled-module negative controls removed the cache early return and accepted-version comparison respectively: unchanged-render sampling and accepted-version redraw assertions failed as expected. Temporary mutants were deleted; production files were never mutated.

The scoped fix rereviews closed all five findings with no further direct regressions: production reviewed context restoration; proof reviewed selected-region switching, off-origin multi-cell scope, palette Repeat and same-source recovery. These were static independent reviews, not duplicate test executions.

After the final production correction: editor-ui build, UI/browser test typechecks, changed-file ESLint and all 82 focused component/caller tests pass (new unit cases below one second). The four previously failing browser journeys pass unchanged; the strengthened legacy sheet/two-board and native seam journeys pass at 4.7 s and 4.1 s after their last test edit. Wide/560px Pixels and Named regions screenshots show the preview below the editing area without control overlap. Store validation passes (669 tracker IDs, 507 plans, 37 folders). Required remote CI still gates merge and closure.

### Final merged acceptance

Audit revision: `4f9590b0cc11a996eb2f7b2a62e451e0736b2220` (PR #4339), containing reviewed head `d9fa4c7b8ab59bf347a5c38d87456e94d0895af9`. Protected [CI run 47478309009](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47478309009) passed every job, including browser editor-web/VS Code, all unit shards, desktop hosts, mobile, goldens and the aggregate gate.

| Remaining acceptance clause | Proof at the final revision | Result |
| --- | --- | --- |
| Bottom repeat/source-neighbor view for accepted artwork without document mutation | `artwork-repeat-preview.test.ts`; `editor-artwork.spec.ts` journeys “a cross-cell sheet stroke…” and “browser artwork seam preview…” | Exact repeated/adjacent pixels, transparent edges, changed tiles/regions, off-origin multi-cell selections, palette routing, unchanged saved bytes, clean/dirty state and retained Redo pass. Unavailable-source and context-restoration regressions pass; unchanged renders do no additional sampling. |

The prior merged acceptance table remains valid and its revision-specific citations are preserved. All original acceptance clauses plus the previously missing preview are now complete. New managed-PNG publication (#3858), VS Code native pixel editing (#3742), and full Epic 30.3 navigation remain explicitly outside this closure.
