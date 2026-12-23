---
id: 167
type: bug
title: "Keep a game paused when focus is lost while a save loads"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5330"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5330"
refined: false
hitl: false
risk: low
severity: P2
---

# Keep a game paused when focus is lost while a save loads

Proof: `packages/runner-web/test/host-state.test.ts`, `tools/browser/tests/live-player.spec.ts`.

## Acceptance

- [ ] After a save loads, the core has the window's present focus.
- [ ] A game that loses focus while a load is waiting runs no tick until focus returns.
