---
id: 133
type: bug
title: "Refresh consumers after partially successful curation publication"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4493"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Refresh consumers after partially successful curation publication

## Description

A TST write followed by failed GPH export leaves published false, so the warm board keeps stale pixels; recovering only GPH does not repair it.

## Acceptance Criteria

Verify: Report durable per-file publication effects even when the group stops, and refresh affected mounted consumers without claiming overall success.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S7: `packages/editor-ui/src/tileset-curation-panel.tsx:183–186; packages/editor-model/src/tileset-curation.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4493
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
