---
id: 159
type: bug
title: "Keep a typed save name when a controller confirms it"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5325"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5325"
refined: false
hitl: false
risk: low
severity: P2
---

# Keep a typed save name when a controller confirms it

Proof: `tools/browser/tests/save-name.spec.ts`, `packages/runner-web/test/host-state.test.ts`.

## Acceptance

- [ ] While a script waits for text, A confirms the typed text and B cancels.
- [ ] A controller button pressed then never reaches the game.
- [ ] A key held while the field opens types nothing, and F3 still works.
