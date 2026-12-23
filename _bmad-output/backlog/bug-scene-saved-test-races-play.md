---
id: 154
type: bug
title: "The managed scene build test looks for a message the game has covered"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5320"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5320"
refined: false
hitl: false
risk: low
severity: P3
---

# The managed scene build test looks for a message the game has covered

Proof: `tools/browser/tests/editor-artwork.spec.ts`, "browser managed scene builds…".

## Acceptance

- [ ] After Play, the test accepts the save message whether or not the game tab already covers it.
