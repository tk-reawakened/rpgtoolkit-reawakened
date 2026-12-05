---
id: 152
type: bug
title: "Use VS Code native tab navigation when returning from curation artwork proof"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4512"
tracker_status: in-progress
hitl: false
risk: low
---

# Use VS Code native tab navigation when returning from curation artwork proof

## Description

The packaged proof attempted to use a browser-only Return to board button. VS Code provides native editor tabs instead.

## Acceptance Criteria

- Return through the existing native Quick Open navigation, without injecting controls or changing application state.
- Retain exact board pixel and unchanged-board-byte assertions; complete the real packaged journey.

## Evidence

bg_1080 timed out on the absent Return to board button. Only host-web provides the shared shell callback. The corrected native navigation and board assertions passed in bg_1087 before a separate checkpoint observation failure.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4512
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
