# Batch 1: stone well and wooden cart (draft candidates)

Two reference-guided props for genuinely missing assets, produced after the first candidate's scoped
review passed. They are **not** in a release pack and are not approved art; independent review and
owner acceptance decide adoption. Supplied artwork is untouched.

## Files

- `stone-well.raw.png`, `wooden-cart.raw.png` — model outputs (RGB, flat #3a4252 background).
- `stone-well-3x3.png`, `wooden-cart-3x3.png` — 96x96 candidates anchored so the lowest opaque pixel is row 94.
- `comparison-1x.png`, `comparison-2x.png` — beside supplied bench, vending machine and hydrant on one baseline.
- `scene-check-1x.png` — both candidates plus supplied props built through `buildScene` and rendered by
  the real headless engine (7,690/7,690 opaque candidate pixels exact, 4 placements, 2 vectors, 0 diagnostics).
- `*.provenance.json` — executed call, verbatim prompt, attachment hashes, raw output hash, modifications,
  terms citation only and no clearance claim.

## Generation

- **stone-well**: session `01a246b0-3ffd-7d92-843f-46f26f9a51cb`, agent `gpt-6.1-terra`, backend `gpt-image (exact version not exposed)`, tool `image_gen.imagegen (Codex built-in)`; parameters `num_last_images_to_include=3`; raw `stone-well.raw.png` (Codex `exec-eed04046-21fe-4f68-b9c2-1cd58ce5f81d.png`) sha256 `5538f1586f6ceb33…`.
- **wooden-cart**: session `01a246b0-3ffd-7740-84f0-05516074237a`, agent `gpt-6.1-terra`, backend `gpt-image (exact version not exposed)`, tool `image_gen.imagegen (Codex built-in)`; parameters `num_last_images_to_include=3`; raw `wooden-cart.raw.png` (Codex `exec-2f61c645-91ab-4574-9cea-6360fbd253c8.png`) sha256 `7c63d7ba7c4fa375…`.

## Matte and anchoring

Background matte including enclosed gaps; enclosed-background key uses the raw image's own colour
(tolerance 3); detached components smaller than six pixels are removed; the baked contact shadow is
cropped; BOX downscale to the 32-px grid; 32-colour quantisation; the lowest opaque pixel is anchored
to row 94. No shadow-trim pass is used (it erased the well shaft and cart rim). Local assertions
require the well shaft opaque, a true gap transparent, and >=95% of far-wheel rim samples opaque.

## Status

Visual review requested. No batch-wide adoption: each prop is judged on its own comparison and the
in-engine capture. Legal clearance is not established; the licence is a project dedication only to
the extent the project holds rights.
