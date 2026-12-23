---
id: 176
type: bug
title: "Name the file in late History problems and clear old ones"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5315"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5315"
refined: false
hitl: false
risk: low
severity: P3
---

# Name the file in late History problems and clear old ones

Proof: `packages/editor-ui/test/document-history-view.test.ts`.

## Acceptance

- [ ] A problem that arrives after another version was chosen names the file or checkpoint it is about.
- [ ] A late restore gives the reason for each file it did not restore.
- [ ] Choosing something else clears an earlier problem, but keeps instructions and results in Checkpoints.
