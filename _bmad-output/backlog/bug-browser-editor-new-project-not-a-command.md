---
id: 112
type: bug
title: "Browser editor: New Project is not a command, and the project buttons hold their own actions (ADR 0038)"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4884"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4884"
refined: false
hitl: false
risk: low
severity: P2
---

# Browser editor: New Project is not a command, and the project buttons hold their own actions (ADR 0038)

The browser editor has no New Project command, and the click handlers for New project, Open project folder and Reopen project in `tools/browser/editor-web/main.tsx` hold the actions themselves. Found by reading the code.

## Acceptance

New, Open and Reopen are registered commands in the palette (with and without a project open), the buttons execute them, and a test fails if a button stops going through its command.
