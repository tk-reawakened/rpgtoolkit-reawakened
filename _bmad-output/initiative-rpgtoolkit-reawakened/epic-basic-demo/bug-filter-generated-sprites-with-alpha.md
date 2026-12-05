---
type: bug
title: "Filter generated scenery sprites with alpha-aware color sampling"
tracker_id: "#4655"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4655"
---

# Filter generated scenery sprites with alpha-aware color sampling

## Description

Generated scenery sprites are downsampled by averaging RGB values against transparent black and selecting alpha separately with nearest-neighbour sampling. Retained silhouette edges can become dark, and narrow visible details can disappear. Filter generated sprite color and coverage together without changing supplied artwork.

## Reproduction

1. Run the scenery sprite generator on its generated sheets.
2. Inspect the reduced inn tap and fireplace foliage at game scale.
3. Compare silhouette-edge colors and narrow detail coverage with the source crop.

## Acceptance

1. Generated sprite colors are filtered with premultiplied alpha so transparent RGB does not darken retained edges.
2. Alpha coverage is filtered with the same downsampling footprint so narrow details are not lost by an unrelated nearest-neighbour sample.
3. Pixel-palette reduction preserves clean transparent pixels and keeps generated details readable at game scale.
4. Supplied sprite source pixels and their released crops remain byte-identical.

## References

- Parent story: `story-03-plan.md` (#4381), which remains draft until full scenery-family acceptance.
- Binding starter contract: `docs/design/basic-demo/starter-contract.md`, §Asset acceptance and rights.
- GitHub issue: [#4655](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4655).
- Guardrails: `docs/guardrails.md`, G7.