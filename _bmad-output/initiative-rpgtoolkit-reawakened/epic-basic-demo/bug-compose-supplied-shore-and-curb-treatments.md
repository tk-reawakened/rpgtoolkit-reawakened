---
type: bug
title: "Compose supplied shoreline and curb artwork into terrain transitions"
tracker_id: "#4629"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4629"
---

# Compose supplied shoreline and curb artwork into terrain transitions

## Description

The generated water, road and paving transitions used tinted bands instead of the existing supplied bank and curb treatments. The source artwork must be composed into the transition tiles without recolouring or replacing those supplied pixels.

## Source evidence

- `media/basic-demo/workbench/scenery/build-terrain.py`: `build_transition` creates 47 situations per transition; the former `STYLES` tinted bands replaced source treatments.
- Supplied tile sources: `media/basic-demo/workbench/terrain-samples/atlas.png` (`bank-north`, `bank-west`, `bank-bend`, brick curbs) and `media/basic-demo/workbench/house-ground/atlas.png` (sidewalk curbs).
- Existing scene proof inputs: `media/basic-demo/workbench/scenery/verify-scenery.mjs`; actual compiled samples are `woodland-route` and `village-green`.
- GitHub issue: [#4629](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4629).

## Acceptance

1. Water, road and paving transition tiles compose the matching supplied shore/curb frame; the other transitions retain their existing authored treatment.
2. The supplied source atlases remain unchanged, and a side-by-side proof distinguishes each supplied frame from its composed transition.
3. The focused seam proof checks all 48 representable windows in both directions for all five transition families with zero boundary-channel error.
4. Real source-built woodland and village scenes are rendered and shown side by side. Their proof is not represented as a release-ready player screenshot or as full scenery acceptance.

## References

- Parent story: `story-03-plan.md` (#4381), which remains draft until full scenery-family acceptance.
- Binding starter contract: `docs/design/basic-demo/starter-contract.md`, §Reusable library release manifest and §Asset acceptance and rights.
- Guardrails: `docs/guardrails.md`, G7.
