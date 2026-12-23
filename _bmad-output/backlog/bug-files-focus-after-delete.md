---
id: 177
type: bug
title: "Keep the keyboard next to a deleted file"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5357"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5357"
refined: false
hitl: false
risk: low
severity: P3
---

# Keep the keyboard next to a deleted file

Proof: `packages/editor-ui/test/shell.test.ts`, `tools/browser/tests/editor-game-file-gone.spec.ts`.

## Acceptance

- [ ] After a delete the keyboard is on the next row, or on the previous one when the last row was deleted.
