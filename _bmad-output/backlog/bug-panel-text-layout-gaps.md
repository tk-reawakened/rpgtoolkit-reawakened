---
id: 181
type: bug
title: "Help marks stay in place and panel lines are true"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5321"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5321"
refined: false
hitl: false
risk: low
severity: P3
---

# Help marks stay in place and panel lines are true

Proof: `tools/browser/tests/editor-panel-text.spec.ts`, `packages/editor-ui/test/game-settings-form.test.ts`.

## Acceptance

- [ ] The start order is named only when something starts.
- [ ] The help mark in the board inspector does not move when it is opened.
- [ ] The Tests panel stays short after a run that finds no tests.
