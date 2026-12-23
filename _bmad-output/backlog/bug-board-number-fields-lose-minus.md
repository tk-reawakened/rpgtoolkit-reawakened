---
id: 135
type: bug
title: "Typing a negative vertex coordinate loses the minus sign"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5286"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5286"
refined: false
hitl: false
risk: low
severity: P2
---

# Typing a negative vertex coordinate loses the minus sign

## Acceptance

- [ ] In the board inspector, `-5` typed one key at a time over a coordinate shows and stores `-5`. Proof: `tools/browser/tests/editor-board-journey.spec.ts`.
- [ ] The board inspector's other number fields keep what is being typed in the same way.
