---
type: bug
title: "Only offer Split editor when an editor document is open"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5114"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5114"
refined: false
hitl: false
risk: low
severity: P2
---

# Only offer Split editor when an editor document is open

## Description
The browser Split editor command should only be available when an editor document can actually be split. It currently falls back to the first board when there is no active document; this behavior is not changed by the separate chrome-presentation story #5108.

## Acceptance Criteria
- With no open editor document, the split affordance is unavailable and the command cannot open an arbitrary board.
- With an open editor document, Split editor is available and creates a second view of the active document.
- If the source document disappears between availability and action, the command refuses safely without choosing a different document.
- Tests and a real-browser check cover both available and unavailable states.
