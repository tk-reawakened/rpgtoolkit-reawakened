---
id: 155
type: bug
title: "New says nothing when it saves a file but cannot open it"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5208"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5208"
refined: false
hitl: false
risk: low
severity: P2
---

# New says nothing when it saves a file but cannot open it

Proof: `tools/browser/tests/editor-new-not-opened.spec.ts` and `tools/editor-vscode-test/test/new-board-hosts.test.ts`.

## Acceptance

- [ ] After New Board, Program, Animation, Font or Animated Tile, a failed open says that the file was saved and why it did not open.
- [ ] The file stays and opens from Files.
- [ ] The board questions close, and a creation that breaks says why.
