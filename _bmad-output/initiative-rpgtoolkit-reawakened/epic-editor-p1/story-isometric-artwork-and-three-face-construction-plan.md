---
title: "Isometric artwork and three-face construction"
type: feature
ticket: 28
created: "2026-12-14"
status: draft
baseline_revision: "1cb68c5dd0513460fa0ccd81396740f34a83371d"
route: full
route_source: auto
risk: high
review: ""
review_source: ""
lenses_ran: []
review_loop_iteration: 0
context:
  - docs/guardrails.md
  - docs/spec/formats/native-artwork-source.md
  - docs/spec/formats/native-tileset.md
  - docs/spec/formats/artwork-interchange.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The shared editor needs non-destructive isometric artwork construction that preserves the editable flat and face sources while producing usable scene assets.

**Approach:** Extend the existing artwork-source and scene-pack workflows for explicit top/left/right construction, anchors, and tall-block components. A normative projection/lowering rule must be approved before implementation; this plan does not guess one.

## Boundaries & Constraints

**Always:** Preserve independently editable sources and stable output identity; use `platform-services` for host I/O and existing authored `solid`/`under` geometry; keep generated-output writes recoverable and reviewable. Use only owner-approved pre.1 recipe semantics unless the ADR 0046 pre.2 amendment is ratified.

**Never:** Flatten or overwrite the only source copy; infer gameplay geometry from transparency; bypass host capabilities; treat input crops as projected geometry; or change a runtime format unless an approved decision explicitly requires it.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Compose | Editable flat/top/left/right sources and approved recipe | Deterministic projected pixels, anchors, seams, and stable component identities; source bytes remain unchanged | Invalid or missing source is located; no partial output is accepted |
| Place | Saved output, explicit solid/under shapes, supported isometric scene | Scene build emits the expected images and vectors in projected coordinates; collision and walk-behind work in the real runner | Unrepresentable geometry blocks the build without replacing prior outputs |
| Cancel / revise | Draft preview, then cancel or revise one face | Cancel leaves accepted/persisted state unchanged; revision updates only dependent outputs | Per-file write failures are reported and recoverable |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/artwork-source-view.tsx` — shared source/recipe UI and capability-gated commands; reuse rather than create a separate isometric editor.
- `packages/editor-model/src/artwork-source-preview.ts` — deterministic raster recipe composition; it does not define face projection or raised geometry.
- `packages/native-data/src/artwork-source.ts` and `packages/native-data/src/scene.ts` — persisted recipe and scene contracts; any new fields need explicit validation and migration behavior.
- `packages/editor-model/src/scene-pack-placements.ts#placementPointForCell` — maps a logical cell to its projected pixel anchor.
- `packages/editor-model/src/scene-pack-images.ts#lowerScenePackImages` and `scene-pack-vectors.ts#lowerScenePackVectors` — existing pack image and anchor-relative solid/under lowering; pack projection must match the scene.
- `packages/editor-model/src/scene-tile-collision.ts#generateSceneTileCollision` — refuses non-2D tile geometry as unproven; do not bypass this guard.
- `docs/spec/formats/native-tileset.md#not-decided-here` and `docs/spec/formats/artwork-interchange.md` — raised-face coordinates, draw order, collision, and walk-behind lowering are not defined; the three-face crop example is not a projection rule.
- Focused tests: `packages/native-data/test/artwork-source.test.ts`, `packages/editor-model/test/artwork-source-preview.test.ts`, `packages/editor-model/test/scene-pack-placement-build.test.ts`, `packages/editor-model/test/scene-tile-collision.test.ts`, and `packages/editor-ui/test/artwork-source-view.test.ts`.

## Tasks & Acceptance

**Execution:**
- [ ] `docs/spec/formats/native-tileset.md` — after the owner selects a direction, specify face projection, anchors, tall-block decomposition, draw order, and solid/under coordinates for both layouts; this is the missing normative output rule.
- [ ] `packages/native-data/src/artwork-source.ts` — only after contract approval, add the smallest validated recipe/output shape and safe round-trip behavior.
- [ ] `packages/editor-model/src/artwork-source-preview.ts` and `packages/editor-ui/src/artwork-source-view.tsx` — compose/edit the approved shape with cancel, revision, and source-preservation behavior.
- [ ] `packages/editor-model/src/scene-pack-images.ts`, `scene-pack-vectors.ts`, and `scene-build.ts` — route approved outputs through the existing pack build path without changing runtime formats unless the ADR requires it.
- [ ] Focused tests — prove both layouts, projected pixels/anchors/seams, stable decomposition identities, save/reopen, cancel, collision, walk-behind, and unchanged unrelated outputs.

**Acceptance Criteria:**
- Given an archway and tall-block source, when composed and revised, then independent expected-pixel tests confirm projection, anchors, seams, and source preservation.
- Given saved outputs in each supported isometric layout, when placed and built in a real scene, then the expected images, collision, and walk-behind appear in the runner.
- Given cancel, invalid input, or a write failure, when the operation ends, then accepted sources and unrelated outputs remain intact and the failure is recoverable.

## Implementation Notes


## Plan Change Log


## Review Triage Log


## Design Notes

The existing pack pipeline already emits prebuilt images at explicit anchors and translates anchor-relative vectors to board coordinates. That is a viable narrow route without a runtime change, but it does not decide how three faces project, how tall blocks decompose, or what geometry belongs to each component. The tile-collision path explicitly refuses isometric tile geometry. Do not implement until the missing rule is approved.

## Verification

**Commands:**
- `pnpm exec tsc -b packages/native-data packages/editor-model packages/editor-ui packages/host-web packages/host-vscode` — expected: all affected package builds succeed.
- `pnpm exec node --test packages/native-data/test/artwork-source.test.ts packages/editor-model/test/artwork-source-preview.test.ts packages/editor-model/test/scene-pack-placement-build.test.ts packages/editor-model/test/scene-tile-collision.test.ts packages/editor-ui/test/artwork-source-view.test.ts` — expected: focused contract, preview, scene-output, collision, and UI regressions pass.

**Manual checks:**
- Save/reopen and revise an archway and tall block in both supported isometric layouts; inspect independent pixel, anchor, seam, component identity, collision, and walk-behind evidence in the actual runner.
- Verify cancel and failed writes preserve the accepted source and unrelated outputs; verify browser and desktop hosts use only their advertised capabilities.
- Require an independent thorough review and required CI before merge; solo review is not a substitute. Do not merge before those gates.

## Dependencies and decisions

Prerequisites #2325 (13.26) and #1852 (12.17) are closed; follow-ups #5075 and #5076 are also closed. ADR 0046's pre.2 recipe amendment remains proposed/delegated and pending owner ratification, so this plan uses only the owner-approved 13.21/pre.1 contract. The 13.21 source/reference approval does not define raised-isometric lowering: `native-tileset.md` says such output remains refused until projected faces, draw order, solid collision, and walk-behind are specified and verified in both layouts. The draft's earlier phrase “existing projection conventions” overstated the evidence.

## Open Questions

1. **Raised-isometric lowering contract:** Does the owner authorize 13.28 to define and approve a new generated-pack contract before implementation? **Option A (recommended):** keep source faces editable and lower components to preprojected pack visuals with explicit anchors and anchor-relative `solid`/`under` polygons, reusing the existing pack image/vector path. The new contract must pin face coordinates, decomposition, draw order, and both layouts; no runtime-format change is needed. **Option B:** do not define this contract in 13.28; keep raised output refused and split/re-scope the story until a separate owner-approved ADR/spec settles it. The current acceptance cannot be completed under B without changing scope.
