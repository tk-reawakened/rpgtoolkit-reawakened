# Representative addition: market stall (draft candidate)

A single reference-guided prop for a genuinely missing asset, produced to test the production
path before any batch. It is **not** in a release pack and is not approved art: independent review
and the owner's later review decide whether this path and this result are acceptable.

## What it is

A small-town market stall (timber counter, striped red-and-cream awning, apple/orange crates).
The supplied street-prop set has no stall, so this adds one rather than replacing anything.

- `market-stall.raw.png` — the model output (RGB, ~1450 px, flat `#3a4252` background).
- `market-stall-matted.png` — background matted and baked contact shadow removed.
- `market-stall-2x2.png`, `market-stall-3x3.png` — 64×64 and 96×96 grid candidates.
- `comparison-1x.png`, `comparison-2x.png` — side by side with supplied street props at game
  scale (1×) and 2×.
- `scene-check-light-1x.png`, `scene-check-dark-1x.png`, `scene-check-light-dark.png` — the
  3×3 candidate built through `buildScene` and rendered by the real headless engine on light
  paving and dark road, beside the supplied bench, vending machine and hydrant (all 3,716 opaque
  candidate pixels match exactly in each scene, zero diagnostics).
- `scene-check-real-1x.png` — supplied sidewalk tile and the supplied Hero figure in a 640×480
  engine scene.
- `actor-front-1x.png`, `actor-behind-1x.png` — the real player drawn by the interactive engine
  profile, with renderer-level depth assertions (`actor-check.mjs`): front draws the hero over
  opaque stall pixels (612 changed pixels over 612 overlapping); behind (x=280) has 82 opaque
  overlapping hero pixels, 0 changed over stall art, and the hero stays visible beside/above the
  stall (338 changed). The mask uses the sprite's full 64 px frame height, matching the rendered
  draw rectangle. The stall's upper body is opaque at that band, so visibility is around its
  edge rather than through an interior opening.
- `actor-collide-1x.png` — the player next to the stall. Collision is proven through the
  movement phase, not a screenshot: at `(264, 320)` an eastward move is `blocked` and stays at
  x=264 with the stall's solid vector, and advances to x=268 with the solid vector removed.

The 3×3 candidate is the recommended read: at 1× it keeps the supplied palette warmth, outline
weight and detail density. Independent review (PropsVisualReview) passed palette, outline weight,
detail density and same-artist impression, and failed the first cut on two points: enclosed slate
background left between posts/behind fruit, and the anchor set by image rectangle rather than the
lowest opaque foot pixel. Both are fixed: background is keyed globally (not only border-connected)
and the lowest opaque pixel is placed on the anchor row (`target - 2`), verified in both engine
scenes. Re-review is required before any batch.

## How it was made

```
codex exec --skip-git-repo-check -C <tmp> -i street-props-a.png -i street-props-b.png \
  -i epic-33-street-props-atlas.png - < market-stall.prompt.txt
```

- Tool: Codex built-in `image_gen.imagegen`, unattended. Session
  `01a24694-2ef0-7c20-b1ff-b7401bd924ec`, 2026-12-05; agent model `gpt-6.1-terra`; image backend
  identified only as `gpt-image` (exact version not exposed).
- Executed call: explicit `referenced_image_paths` attempts failed; the successful call used
  `num_last_images_to_include: 3` with a rewritten prompt. Exact prompt, parameters and attachment
  SHA-256 digests are in `provenance.json`.
- Attachments: the three supplied street-prop files, used as visual references only; their hashes
  and paths are recorded and they are not redistributed.
- Terms: OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (citation only, not proof of
  the agreement governing the account).
- Modifications: background matte including enclosed gaps; an outline-preserving cleanup that
  removes only bluish shadow remnants **not adjacent to saturated art** (the earlier blanket
  per-pixel eraser was rejected because it removed outline pixels); contact-shadow crop; BOX
  downscale to the 32-px grid; 32-colour quantisation; anchoring the lowest opaque foot pixel to
  the anchor row (`adopt.py`); no hand repainting. References are not modified.
- Licence: project dedication (CC0-1.0 only to the extent the project holds rights); legal
  clearance is not established.

## What still needs a decision

The exact legal fact not established here is whether the account's OpenAI output terms together
with the owner's authorization are sufficient for a CC0 dedication of generated derivatives. The
record states what is known; it does not assert clearance.

## Reproduce

```
python3 adopt.py   # rewrites the matted/1x/2x/comparison files from market-stall.raw.png
```
