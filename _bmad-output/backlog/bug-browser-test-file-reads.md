---
id: 166
type: bug
title: "Repeat a browser test's file read that met a save"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5345"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5345"
refined: false
hitl: false
risk: low
severity: P3
---

# Repeat a browser test's file read that met a save

Proof: `tools/browser/tests/editor-stored-file-retry.spec.ts`.

## Acceptance

- [ ] Every read-only page read of stored files goes through one bounded retry.
- [ ] Only a read that met a save is repeated; an absent file is still reported at once.
