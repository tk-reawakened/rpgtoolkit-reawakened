---
id: 178
type: bug
title: "Retry a browser test read that overlaps a save"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5360"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5360"
refined: false
hitl: false
risk: low
severity: P3
---

# Retry a browser test read that overlaps a save

Proof: `tools/browser/tests/editor-stored-file-retry.spec.ts`.

## Acceptance

- [ ] The shared read helper tries a NotFoundError again a few times before it reports it.
