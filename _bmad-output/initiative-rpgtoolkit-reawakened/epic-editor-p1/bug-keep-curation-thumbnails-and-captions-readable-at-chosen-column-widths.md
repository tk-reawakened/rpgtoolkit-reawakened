---
id: 148
type: bug
title: "Keep curation thumbnails and captions readable at chosen column widths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4508"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Keep curation thumbnails and captions readable at chosen column widths

## Description

Eight columns in a narrow working pane squeeze thumbnails and wrap Tile captions one character per line.

## Acceptance Criteria

Verify: Give cells usable minimum dimensions, preserve pixel preview size, place/truncate captions accessibly, and scroll the sheet rather than shrinking it illegibly.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding V2: `/tmp/tkr-1730-browser-shots/tileset-curation-wide.png; packages/editor-ui/src/tileset-curation.css`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4508
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
