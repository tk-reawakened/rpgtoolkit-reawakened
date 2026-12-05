---
type: bug
title: "Record generated scenery composition and texture derivations"
tracker_id: "#4628"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4628"
---

# Record generated scenery composition and texture derivations

## Description

The released scenery pack manifests describe the terrain atlases as procedural or list only source crops. They omit the transition composition, generated-texture quantization and downsampling, and wood-floor shifts that produce the shipped bytes. Record each source and derivation without implying that supplied-art rights are cleared.

## Reproduction

1. Build the scenery library from the checked-in source documents.
2. Inspect the outdoor/interior pack manifest source records and the generated texture records.
3. Compare those records with the source recipes and build steps used to compose transitions, quantize generated textures, and create wood variants.

## Acceptance

1. Every generated terrain atlas and texture records its actual source, transformation, and relevant parameters.
2. Supplied-source derivations identify the archive set and frame; generated-source derivations identify the image sheet and square.
3. Pack notices do not claim that supplied art is rights-cleared or that the output was made without supplied-art inputs.
4. Rebuilding the library reproduces the checked-in manifest records.

## References

- Parent story: `story-03-plan.md` (#4381), which remains draft until full scenery-family acceptance.
- Binding starter contract: `docs/design/basic-demo/starter-contract.md`, §Reusable library release manifest and §Asset acceptance and rights.
- GitHub issue: [#4628](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4628).
- Guardrails: `docs/guardrails.md`, G7.