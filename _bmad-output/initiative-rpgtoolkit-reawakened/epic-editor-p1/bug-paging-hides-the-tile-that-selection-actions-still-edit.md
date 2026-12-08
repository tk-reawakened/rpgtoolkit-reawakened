---
id: 94
type: bug
title: "Paging hides the tile that selection actions still edit"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4453"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Paging hides the tile that selection actions still edit

## Description

Select tile 1 in a legacy set and page to tile 65. The model retains tile 1 as selected, but the inspector only searches the current page and now says “No tile selected”; Delete remains enabled and deletes the off-page tile 1. Keep the selected tile's identity and preview visible independently of paging, or clear the selection when it leaves the visible page and disable selection-dependent actions.

## Acceptance Criteria

Keep the selected identity visible independently of paging or clear off-page selection and disable selection-dependent actions.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4453
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx:232-234` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
