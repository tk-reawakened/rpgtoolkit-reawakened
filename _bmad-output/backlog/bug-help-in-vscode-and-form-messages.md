---
id: 163
type: bug
title: "Open every Help page in VS Code and correct the form messages"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5301"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5301"
refined: false
hitl: false
risk: low
severity: P2
---

# Open every Help page in VS Code and correct the form messages

Proof: `packages/host-vscode/test/help-pages.test.ts`, `packages/editor-ui/test/battle-data-view.test.ts`, `packages/editor-ui/test/enemy-authoring-view.test.ts`, `packages/editor-ui/test/item-authoring-view.test.ts`.

## Acceptance

- [ ] A VS Code command opens each page in `docs/help`.
- [ ] A linked file says whether it is being checked, missing or unreadable.
- [ ] Text held during a conflict on disk can be discarded, and the message says so.
- [ ] The run hint agrees with the game for every stored value.
