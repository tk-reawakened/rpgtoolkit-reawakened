---
id: 153
type: bug
title: "The board's per-cell tile row shows by default"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5024"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5024"
refined: false
hitl: false
risk: low
severity: P1
---

# The board's per-cell tile row shows by default

Proof: `tools/browser/tests/editor-board-tile-entry.spec.ts` and `packages/editor-ui/test/board-view.test.ts`.

## Acceptance

- [ ] The tile field, brush button and artwork button of the current cell are not in the default view.
- [ ] Enter on the canvas, or Edit Cell Tile, opens them in view with the whole tile name.
- [ ] Enter in the field paints and Escape changes nothing; both return to the board.
