---
id: 161
type: bug
title: "Stop the Save As browser test racing the project switch"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5343"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5343"
refined: false
hitl: false
risk: low
severity: P3
---

# Stop the Save As browser test racing the project switch

Proof: `tools/browser/tests/editor-update.spec.ts`.

## Acceptance

- [ ] The test releases the held write only after the editor has refused the project switch.
