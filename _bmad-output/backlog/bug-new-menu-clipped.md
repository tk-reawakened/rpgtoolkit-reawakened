---
id: 146
type: bug
title: "The New menu is clipped by the left drawer"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5004"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5004"
refined: false
hitl: false
risk: low
severity: P1
---

# The New menu is clipped by the left drawer

Proof: `tools/browser/tests/editor-drawer-rail.spec.ts`.

## Acceptance

- [ ] The New menu is drawn whole, above every pane, at 1440 × 900 and 1024 × 768.
- [ ] Escape closes it and returns focus to its button.
