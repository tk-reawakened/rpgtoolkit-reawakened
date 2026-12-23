---
id: 172
type: bug
title: "Keep tile text typed while a paint is pending"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5335"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5335"
refined: false
hitl: false
risk: low
severity: P3
---

# Keep tile text typed while a paint is pending

Proof: `packages/editor-ui/test/board-view.test.ts`.

## Acceptance

- [ ] Text typed in a cell's tile field stays when that cell's tile changes before the text is painted.
- [ ] Painted text, cancelled text and text for another cell do not stay.
- [ ] Escape on the board closes the open tile field, and the next Escape clears the selection.
