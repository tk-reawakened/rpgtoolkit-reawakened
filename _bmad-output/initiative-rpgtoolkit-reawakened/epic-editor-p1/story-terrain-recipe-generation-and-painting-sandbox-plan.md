---
type: feature
title: "Terrain recipe generation and painting sandbox"
ticket: 27
status: draft
risk: high
---

## Intent

Generate the approved native terrain variant set from editable base and edge recipes, with a sandbox for islands, corners, junctions and narrow passages that uses the actual terrain-painting provider.

## Scope and acceptance

1. Take editable base/edge/corner inputs and approved generation parameters to build the complete native terrain-role set, including its 47-variant layout where specified by 21. Keep recipes and deliberate per-role overrides editable.
2. Label generated native roles and all missing assignments explicitly. Native role order and the legacy 52-slot order stay separate; the legacy order is the table in [autotiling.md](../../../docs/spec/editor/autotiling.md), settled by 7.
3. Provide a sandbox with island, edge, inner/outer corner, junction and narrow-passage arrangements. It calls the actual 8 painting/re-evaluation service; it is not a second implementation with nicer preview results.
4. Save the generated kit and place it in a scene through the existing 12.17 collision/under provider. Changing terrain art must not silently rewrite unrelated gameplay properties.
5. Regeneration tracks changed inputs and preserves role identities and overrides, with reviewed replacement and truthful per-file output/recovery results.
6. Independently check every required role and representative neighbourhoods, then revise an input and compare sandbox, saved/reopened kit and real scene/runner results. Native and legacy mapping evidence remain separate.
7. **Export to the original format.** Write a generated terrain as an `AUTOTILES_` 52-slot tileset in the spec's slot order, with slots 9, 18, 27, 36 and 45 left unused, so it works in the original editor and in existing projects. The original never shipped an autotile set or a tool for making one; this is the first.
8. **Import other layouts.** Remap a documented third-party 47-tile layout (for example a labelled blob sheet) to shapes, so authors can reuse art they already have. A layout is imported only from a declared mapping, never guessed from the cell count.

## Verification

Generate all required variants, compare independent expected neighbourhoods in the sandbox and a saved scene, revise an input and preserve overrides, export an `AUTOTILES_` set whose slots match the spec's table, import a documented third-party layout, and keep native role order separate from the legacy 52-slot order.

## Dependencies and decisions

Prerequisites 13.26, 13.8 and 12.17 are marked done. 13.21 is also marked done; its native artwork and tileset contracts define the current records and role/output surfaces. They do not define how base, edge and corner artwork combines into each generated role. Read the [epic](epic-editor-p1.md), [owner refinement decisions](discovery/art-workspace-refinement.md), [research](../../../docs/findings/pixel-art-platform/research.md), [ADR 0022](../../../docs/adr/0022-shared-editor-authoring-contracts.md) and [ADR 0031](../../../docs/adr/0031-owned-art-editor-with-permissive-reuse.md). A-6 maps to CAP-16. Keep model/host boundaries, permissive licensing and fast focused verification; browser-led presentation is not a deterministic-runtime restriction. Do not claim runtime animation behavior: issue #3244 still lacks full runner playback proof.

## Code map

- `docs/spec/formats/native-artwork-source.md` and `docs/spec/formats/artwork-interchange.md` define ordered pixel recipes and transforms. The recipe contract explicitly says this is pixel assembly, not a terrain rule/autotiler; it provides no mask operation.
- `packages/editor-model/src/terrain-matcher.ts` (`compileTerrainMatcher`, `inspectTerrainRoles`) supplies the existing `blob-8` role/mask table. `docs/spec/editor/autotiling.md` defines the separate legacy `AUTOTILES_` 52-slot order; `packages/editor-model/src/board-autotile.ts` is the legacy path, so native role order must not be reused as legacy slot order.
- `packages/editor-model/src/scene-terrain-build.ts` and `scene-terrain.ts` are the existing native scene build/paint model; `packages/editor-ui/src/terrain-scene-view.tsx` is the existing terrain editor and preview surface. The sandbox must exercise this provider rather than add a second painting implementation.
- Relevant existing tests: `packages/editor-model/test/terrain-matcher.test.ts`, `terrain-roles.test.ts`, `scene-terrain.test.ts`, `board-autotile.test.ts`, and `packages/editor-ui/test/terrain-scene-roles-view.test.ts`, `board-autotile-view.test.ts`.

## Open question

The approved role set and legacy export table are known, but the source contracts do not specify which base/edge/corner pieces generate each role, their inclusion/ordering rules, or how regeneration interacts with deliberate per-role overrides. The current recipe contract cannot infer that composition from a mask. **Recommended bounded default:** generate each of the 47 existing roles from an explicit, editable ordered recipe keyed by role, using authored base/edge/corner samples and the existing recipe transforms; preserve role identity and deliberate overrides on regeneration, with no new serialized fields or inferred image layout. If the intended behavior is automatic mask-driven edge/corner assembly instead, the exact piece-coverage and compositing-order table needs owner approval first.
