---
id: 83
type: bug
title: "Browser GPH proof wildcards cannot match their fixture paths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4442"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Browser GPH proof wildcards cannot match their fixture paths

## Description

The 16- and 32-pixel proof enters `Game/Example/Tiles/...` into the wildcard field. The model strips the owning game's Tiles root before matching, so its inputs are `import-16-a.gph`, `import-16-b.gph`, and `import-32.gph`. Neither proof wildcard can match its fixture, and the browser journey stops before exercising GPH insertion. Pass relative patterns and retain full paths only for backing reads and preview labels.

## Acceptance Criteria

Use Tiles-relative wildcard inputs while retaining qualified backing-file checks and decoded pixel assertions.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4442
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/browser/tests/editor-tileset-curation.spec.ts:195-200` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
