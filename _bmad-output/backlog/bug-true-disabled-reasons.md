---
id: 174
type: bug
title: "Give true reasons on disabled commands"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5306"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5306"
refined: false
hitl: false
risk: low
severity: P3
---

# Give true reasons on disabled commands

Proof: `packages/editor-ui/test/document-status.test.ts`, `packages/editor-ui/test/board-objects-view.test.ts`, `packages/editor-ui/test/shell.test.ts`.

## Acceptance

- [ ] A disabled Save says what is in the way: a conflict, a save in progress, a read-only file or no changes.
- [ ] Each corrected command names the state it is in, in a few words.
- [ ] Ctrl+P in a palette that searches symbols or commands goes to the files.
