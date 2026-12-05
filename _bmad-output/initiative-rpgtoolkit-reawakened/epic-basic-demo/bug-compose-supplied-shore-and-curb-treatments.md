---
type: bug
title: "Compose supplied shoreline and curb artwork into terrain transitions"
tracker_id: "#4629"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4629"
---

# Compose supplied shoreline and curb artwork into terrain transitions

## Description

The supplied bank and curb treatments are now present in generated terrain, but some edge orientations and turns paste the source art at coordinates that do not match the transition boundary. Align the supplied art with each actual straight edge and corner, while retaining its source pixels.

## Source evidence

- `media/basic-demo/workbench/scenery/build-terrain.py`: `build_transition` creates 47 situations per transition; the former `STYLES` tinted bands replaced source treatments.
- Supplied tile sources: `media/basic-demo/workbench/terrain-samples/atlas.png` (`bank-north`, `bank-west`, `bank-bend`, brick curbs) and `media/basic-demo/workbench/house-ground/atlas.png` (sidewalk curbs).
- Existing scene proof inputs: `media/basic-demo/workbench/scenery/verify-scenery.mjs`; actual compiled samples are `woodland-route` and `village-green`.
- GitHub issue: [#4629](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4629).

## Acceptance

1. Water, road and paving transition tiles compose correctly oriented supplied shore/curb art at the matching boundary; other transitions retain their authored treatment.
2. The supplied source atlases remain unchanged. Side-by-side proof shows oriented straight edges and turns at game scale.
3. An independent seam check covers legal neighbourhood combinations, diagonal turns, and all fill variants without using the production painter or edge selector as its oracle.
4. Real source-built woodland and village scenes are rendered and shown side by side. Their proof is not represented as a release-ready player screenshot or full scenery acceptance.

## References

- Parent story: `story-03-plan.md` (#4381), which remains draft until full scenery-family acceptance.
- Binding starter contract: `docs/design/basic-demo/starter-contract.md`, §Reusable library release manifest and §Asset acceptance and rights.
- Guardrails: `docs/guardrails.md`, G7.
