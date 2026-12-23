---
id: 137
type: bug
title: "Cancelling a run setup while the game starts leaves a run with no Stop button"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5289"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5289"
refined: false
hitl: false
risk: low
severity: P2
---

# Cancelling a run setup while the game starts leaves a run with no Stop button

## Acceptance

- [ ] Cancel before the game starts leaves no run. Proof: `packages/editor-ui/test/run-view.test.ts`.
- [ ] Cancel at the moment the game starts stops that run.
