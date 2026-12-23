---
id: 190
type: bug
title: "About link entries in the native Help menu work while About is open"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5154"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5154"
refined: false
hitl: false
risk: low
severity: P2
---

# About link entries in the native Help menu work while About is open

Proof: `packages/editor-ui/test/shell.test.ts`, `tools/desktop/editor-security.spec.ts`.

## Acceptance

- [ ] The enabled About link entries work over the About dialog; no other entry does.
- [ ] A desktop test runs a link from the command palette and sees the allowed address opened.
