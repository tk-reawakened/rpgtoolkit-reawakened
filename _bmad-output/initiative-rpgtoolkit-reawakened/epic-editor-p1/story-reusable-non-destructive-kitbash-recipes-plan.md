---
type: feature
title: "Reusable non-destructive kitbash recipes"
ticket: 26
status: draft
risk: high
---

## Intent

Compose referenced source pieces, transforms and editable adjustments into reusable recipes with saved parameters, explicit overrides and source-change regeneration while preserving original pixels and stable output identities.

## Scope and acceptance

**Recipe contract status:** proposed, approved by the project director acting under the owner’s all-day delegation on 2026-12-12, pending owner ratification. See the [ADR 0046 amendment](../../../docs/adr/0046-native-artwork-source-and-interchange.md#amendment-2026-12-12-editable-kitbash-recipes) and the [`.tkrart` `pre.2` rules](../../../docs/spec/formats/native-artwork-source.md#kitbash-recipes-in-100-pre2).

1. Compose ordered, referenced pieces with crop, placement, a horizontal flip, quarter turns and exact RGB replacements. Author the recipe, not a screenshot or a derived raster. Read `pre.1` unchanged and upgrade only through an explicit undoable edit.
2. Save reusable parameters and a local composite recolour override. Reuse the shared recipe via source/frame/region references; each variant keeps its own output identity and local override.
3. After saving the recipe and local override, revise the shared source and independently revise the variant’s local override. Identify affected outputs and offer reviewed regeneration. Regenerate and reopen both documents; preserve original artwork, apply the latest local override to the updated source, and diagnose missing pieces or dependency cycles without substitutes or a false claim of freshness.
4. Generate outputs through the adapter from 13.22. Reuse drawing/effect services from 13.3/13.23 and existing tile/pack references; do not add another compositor or document model.
5. Preview leaves the working copy clean; Apply is undoable. Save and reopen a recipe-only revision in a writable browser project without creating a managed PNG. Refuse a mixed revision that needs new managed pixels on an unsupported host. Keep edits accepted while Save is in flight dirty. Report source and generated-file results separately and preserve recovery after failure. The desktop-first pixel publication rule remains unchanged and is not a prerequisite for this recipe-only save.

## Verification

- Check exact RGBA for an asymmetric, non-square crop with flip then turn, signed clipping and translucent overlap. Check non-cascading RGB replacement, alpha preservation, ordered local recolour and existing PNG patch erasure. Check both closed stamps, explicit upgrade/Undo and unchanged `pre.1` pixels.
- In a writable browser project, build a house from shared roof, wall and door pieces and reuse it in a variant with a local recolour. Preview and cancel without editing, then apply, undo/redo, Save and reopen. Confirm the saved recipe and override, byte-identical input PNGs, no new managed PNGs, and no generated writes from source Save.
- After the browser save/reopen proof, change the shared source and separately revise the variant’s local override. Observe stale affected outputs, regenerate through 13.22, then reopen both documents. Check exact affected runner pixels reflect both edits, stable output identities, the latest override, and no rewrites of unrelated output files. Exercise missing sources, cycles, an edit during Save and a failed write; prove local work and recovery are retained and stale or partial output is not accepted for Play or export.

## Dependencies and decisions

Prerequisites: 13.23. Owner-approved breakdown; the corresponding tracker issue is recorded in tickets.toml. Contract choices still require the approval specified in 13.21. Read the [epic](epic-editor-p1.md), [owner refinement decisions](discovery/art-workspace-refinement.md), [research](../../../docs/findings/pixel-art-platform/research.md), [ADR 0022](../../../docs/adr/0022-shared-editor-authoring-contracts.md) and [ADR 0031](../../../docs/adr/0031-owned-art-editor-with-permissive-reuse.md). A-5 maps to CAP-16. No code implements an unsettled format/timing choice before 21's normative approval. Keep model/host boundaries, permissive licensing and fast focused verification; browser-led presentation is not a deterministic-runtime restriction.
