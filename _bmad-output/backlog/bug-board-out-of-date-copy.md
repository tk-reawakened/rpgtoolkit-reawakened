---
id: 171
type: bug
title: "Say what to do when a board edit is out of date"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5322"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5322"
refined: false
hitl: false
risk: low
severity: P3
---

# Say what to do when a board edit is out of date

Proof: `packages/editor-ui/test/board-objects-view.test.ts`, `packages/editor-ui/test/board-lighting-view.test.ts`.

## Acceptance

- [ ] A created file that was not attached is to be chosen, not made again.
- [ ] A refused Lights and shading edit says that the board is unchanged.
