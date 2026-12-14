---
type: bug
title: "Hide Return to board when there is no returnable visit"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5113"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5113"
refined: false
hitl: false
risk: low
severity: P2
---

# Hide Return to board when there is no returnable visit

## Description
The Return to board control should only appear when a real board visit has captured an origin that can be returned to. The toolbar story #5006 already describes this applicability rule; this issue tracks the reported behavior separately from chrome presentation.

## Acceptance Criteria
- When no returnable board visit exists, the Return to board control is absent.
- After a real related-board visit, the control appears and returns to the captured origin.
- If the captured origin is no longer available, the action refuses safely rather than selecting a guessed board.
- Tests and a real-browser check cover the no-visit, valid-visit and unavailable-origin states.
