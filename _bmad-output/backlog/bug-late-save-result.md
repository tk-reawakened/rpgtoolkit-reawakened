---
id: 170
type: bug
title: "Record a save that ends after another project opened"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5347"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5347"
refined: false
hitl: false
risk: low
severity: P3
---

# Record a save that ends after another project opened

Proof: `packages/host-web/test/document-actions.test.ts`.

## Acceptance

- [ ] A Save, Save As or Save All result that arrives after another project opened is in the output log.
- [ ] It is not shown in the status line of the other project.
