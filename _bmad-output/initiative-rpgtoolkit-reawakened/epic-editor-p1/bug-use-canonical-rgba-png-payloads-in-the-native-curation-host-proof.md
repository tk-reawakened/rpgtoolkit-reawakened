---
id: 111
type: bug
title: "Use canonical RGBA PNG payloads in the native curation host proof"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4470"
tracker_status: in-progress
status: in-progress
hitl: false
risk: low
---

# Use canonical RGBA PNG payloads in the native curation host proof

## Description

The real browser refuses native transfer because the managed-artwork fixture uses the generic scene PNG encoder, which chooses indexed color for its three-color sheet. Managed artwork correctly requires static, non-interlaced 8-bit RGBA PNG.

## Acceptance Criteria

Verify: The fixture supplies canonical RGBA bytes with unchanged source pixels and the matching content-addressed filename. The actual browser native copy, rebuild, saved-brush reorder, fresh stamp and reopen journey passes without weakening production validation. Packaged VS Code still refuses managed inputs it cannot read with a strict bound.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4470
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
