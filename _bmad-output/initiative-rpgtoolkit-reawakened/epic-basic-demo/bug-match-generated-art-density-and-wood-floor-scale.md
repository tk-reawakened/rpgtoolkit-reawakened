---
type: bug
title: "Match generated scenery density and add wood-floor variety"
tracker_id: "#4631"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4631"
---

# Match generated scenery density and add wood-floor variety

## Description

New scenery additions had softer edges and finer, less limited color shading than the supplied artwork. The wood floor also repeated a single 32-pixel tile. Improve only generated additions; preserve supplied pixels and design choices.

## Source evidence

- `media/basic-demo/workbench/scenery/build-sprites.py`: generated additions are scaled and packed into release atlases.
- `media/basic-demo/workbench/scenery/build-materials.py`: generated surface squares are reduced to 32-pixel textures.
- `media/basic-demo/workbench/scenery/proof/style-comparison.png`: supplied archive art, generated additions, and the three wood-floor variants side by side.
- GitHub issue: [#4631](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4631).

## Acceptance

1. Generated additions use coarser pixel clusters and a limited palette at game scale; supplied/archive source artwork is not replaced or edited.
2. Wood-floor material offers three distinct 32-pixel variants in the built tileset and its repeated sample no longer uses one identical tile exclusively.
3. Comparison proof shows supplied artwork separately from additions and all wood-floor variants; source-built scene proof is included without asserting complete family acceptance.
4. Generated outputs retain provenance and build through the existing scenery pipeline.

## References

- Parent story: `story-03-plan.md` (#4381), which remains draft until full scenery-family acceptance.
- Binding starter contract: `docs/design/basic-demo/starter-contract.md`, §Reusable library release manifest and §Asset acceptance and rights.
- Guardrails: `docs/guardrails.md`, G7.
