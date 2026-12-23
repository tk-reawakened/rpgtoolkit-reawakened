---
id: 158
type: bug
title: "Prove what happens when the active game file is renamed or deleted"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5206"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5206"
refined: false
hitl: false
risk: low
severity: P2
---

# Prove what happens when the active game file is renamed or deleted

Proof: `tools/browser/tests/editor-game-file-gone.spec.ts`.

## Acceptance

- [ ] While the game file is open, Files refuses to rename or delete it and says why.
- [ ] When the game file is gone, Game settings says that it could not be opened.
