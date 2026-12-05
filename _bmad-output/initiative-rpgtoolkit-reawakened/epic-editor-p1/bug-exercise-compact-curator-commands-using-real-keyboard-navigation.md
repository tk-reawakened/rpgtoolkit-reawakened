---
id: 146
type: bug
title: "Exercise compact curator commands using real keyboard navigation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4506"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Exercise compact curator commands using real keyboard navigation

## Description

Programmatic focus does not prove the compact curator is reachable by Tab; keyboard presses occur outside the curator.

## Acceptance Criteria

Verify: Tab to a visible curator control at compact width and activate a registered action with an observable draft change.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A8: `tools/browser/tests/editor-tileset-curation.spec.ts:185–189`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4506
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
