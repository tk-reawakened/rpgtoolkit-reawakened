---
type: feature
title: "Reusable non-destructive kitbash recipes"
ticket: 26
status: in-review
risk: high
route: full
route_source: auto
review: quick
review_source: pinned
baseline_revision: b9899765205e0fe3d35ba2272831c1d85d48b26c
---

## Intent

Compose referenced source pieces, transforms and editable adjustments into reusable recipes with saved parameters, explicit overrides and source-change regeneration while preserving original pixels and stable output identities.

## Scope and acceptance

Contract choices are settled by merged amendment #5059 (`d58150f50feff6108ef6db00b63fb2804095149f`) and the normative [native artwork source contract](../../../docs/spec/formats/native-artwork-source.md). Implement that contract without changing it.

1. Compose ordered, referenced pieces with crop, placement, horizontal flip, quarter turns and exact RGB replacements. Author the recipe, not a screenshot or derived raster. Read `pre.1` unchanged and upgrade only through an explicit, undoable edit.
2. Save reusable parameters and a local composite recolour override. Reuse shared recipes via source/frame/region references; each variant keeps its own output identity and local override.
3. After saving, revise the shared source and independently revise the variant's local override. Identify affected outputs and offer reviewed regeneration. Regenerate and reopen both documents; preserve original artwork, apply the latest override to updated source, and diagnose missing pieces or dependency cycles without substitutes or false freshness.
4. Generate outputs through the existing adapter from 13.22. Reuse drawing/effect services from 13.3/13.23 and existing tile/pack references; do not add another compositor or document model.
5. Preview leaves the working copy clean; Apply is undoable. Save and reopen a recipe-only revision in a writable browser project without creating a managed PNG. Refuse a mixed revision that needs new managed pixels on an unsupported host. Keep edits accepted while Save is in flight dirty. Report source and generated-file results separately and preserve recovery after failure. Desktop-first pixel publication remains unchanged; do not authorize VS Code native pixel writes (#3742).

## Code Map

- `packages/native-data/src/artwork-source.ts` owns version dispatch, closed schema validation, recipe/override types and references; extend its reader/writer to conform to the already merged `docs/spec/schemas/tkr-artwork-source.schema.json`.
- `packages/editor-model/src/artwork-source-preview.ts` owns bounded dependency resolution and `composeArtworkSource`; extend its existing recipe/cel/override pipeline for transform, piece recolour and local recolour, including work accounting. Do not create a second compositor.
- `packages/editor-model/src/artwork-source-document.ts` owns source-document mutations and save behavior. Use its undoable commands and manifest-only recipe save; keep pixel payload publication refused where unsupported.
- `packages/editor-ui/src/artwork-source-view.tsx` owns the shared source editor UI; add recipe/override editing through registered commands, preserving browser/editor host boundaries.
- `packages/host-web/src/artwork-source-checkpoint.ts` snapshots the transitive source/payload closure before browser manifest replacement; use `artworkSourceReferences` so instruction-only pre.2 recolour overrides are not mistaken for PNG paths.
- `packages/editor-model/src/scene-managed-artwork.ts` connects prepared managed sources to scene composition; existing 13.22 build/output adapter and `packages/editor-model/src/scene-pack-images.ts` are the regeneration path. Source Save must not write derived outputs.
- Existing focused tests are in `packages/native-data/test/artwork-source.test.ts`, `packages/editor-model/test/artwork-source-preview.test.ts`, `packages/editor-model/test/artwork-source-document.test.ts`, `packages/editor-ui/test/artwork-source-view.test.ts`, and `tools/browser/tests/editor-artwork.spec.ts`; use the real browser file-system harness for persisted-output proof.

## Frozen after approval

- Use the merged `pre.2` wire contract: crop, flip, clockwise quarter-turn, destination clip, exact non-cascading RGB recolour preserving alpha; then visible cels and ordered local recolour/PNG patches. Keep pre.1 results unchanged; upgrade explicitly and undoably.
- Save recipe-only instructions in the browser manifest. Do not create managed PNGs or generated outputs during source Save. Refuse mixed edits requiring new PNGs on unsupported hosts and leave them dirty. Do not authorize VS Code pixel writes.
- Prove saved source and local override survive revision, regeneration and reopen with exact pixels, unchanged originals and stable output identities; failures remain recoverable and stale output cannot be treated current.
- Reuse existing source compositor, editor history, and 13.22 output adapter. No new compositor, document model, output format, or group-playback contract.

## Verification

- Assert exact RGBA for asymmetric non-square crops, flip/turn order, signed clipping, translucent overlap, alpha-preserving non-cascading recolour, ordered local recolour and PNG-patch erase. Cover both stamps, explicit upgrade/undo, unchanged pre.1 pixels, malformed input, cycles and work limits.
- In a writable browser project, build roof/wall/door recipes and a variant with local recolour. Preview/cancel, apply, undo/redo, Save/reopen; prove manifest instructions persist, source PNG bytes are unchanged, no managed PNG is created, and source Save does not write generated files. Browser folder writes for new PNG publication remain refused.
- Revise shared source and variant override independently; regenerate through 13.22, reopen both documents and compare exact runner pixels, stable IDs, latest override and untouched unrelated outputs. Exercise missing sources, cycles, edit-during-save and failed write recovery; reject stale/partial outputs for Play/export.
- Request independent review against the exact implementation SHA, explicitly including no-replace/publication guarantees on the real host. Run focused tests and required gates; do not claim closure before review and merge.

## Dependencies and decisions

Prerequisite 13.23 is merged; 13.21 contract review is represented by merged #5059. The plan's prior approval blocker is resolved by the merged normative contract and the owner's explicit instruction to proceed against it. Read the [epic](epic-editor-p1.md), [owner refinement decisions](discovery/art-workspace-refinement.md), [research](../../../docs/findings/pixel-art-platform/research.md), [ADR 0022](../../../docs/adr/0022-shared-editor-authoring-contracts.md) and [ADR 0031](../../../docs/adr/0031-owned-art-editor-with-permissive-reuse.md). Keep model/host boundaries, permissive licensing and fast focused verification; browser-led presentation is not a deterministic-runtime restriction.
