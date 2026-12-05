---
id: 134
type: bug
title: "Invalidate a board brush whose saved tileset slot was removed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4494"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Invalidate a board brush whose saved tileset slot was removed

## Description

After shrinking a set, the gallery refresh retains a removed last-slot reference and the board still offers to paint it.

## Acceptance Criteria

Verify: Clear removed numeric selections, refresh surviving selection metadata, preserve existing placed cells and unrelated selections.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S8: `packages/editor-ui/src/tileset-browser.tsx:304–307`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4494
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
