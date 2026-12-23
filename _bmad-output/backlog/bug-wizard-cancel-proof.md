---
id: 191
type: bug
title: "Cancelling New project is shown to write nothing"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5268"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5268"
refined: false
hitl: false
risk: low
severity: P3
---

# Cancelling New project is shown to write nothing

Proof: `tools/browser/tests/editor-extras-wizard.spec.ts`.

## Acceptance

- [ ] The chosen folder has no entries at all after cancel.
- [ ] Without a folder picker neither browser storage nor the recent list gains a project.
