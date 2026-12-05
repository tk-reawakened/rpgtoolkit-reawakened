---
type: bug
title: "Under-region redraw paints same-layer tiles across the polygon"
parent: epic-basic-demo
tracker_id: "#4651"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4651"
refined: false
hitl: false
risk: medium
severity: P2
---

# Under-region redraw paints same-layer tiles across the polygon

## Description

Activating an image prop's walk-behind region redraws same-layer tiles across the whole under polygon (compose.ts:379-425), so on a populated tile layer a tile can cover an actor through transparent prop pixels. The authored under regions are therefore withdrawn from the packs, and #4641 stays open. Evidence: geometry_tiles.mjs; with under regions removed it reports transparentOverdraw 0 but opaqueCovered 614, showing the remaining image/sprite ordering question.

## Reproduction / evidence

GitHub issue #4651; preflight --check-stock returned not_found with no plan mentions. geometry_occlusion.mjs (empty tile layer) and geometry_tiles.mjs (populated layer) record the contrast.

## Acceptance

A supported compositor-safe under mechanism (or documented silhouette geometry) with a populated-tile regression proving actor pixels behind transparent prop pixels match an actor-only render, both front and behind.

## References

- GitHub: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4651
- Parent epic: #4036
