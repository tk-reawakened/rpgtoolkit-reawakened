---
id: 169
type: bug
title: "Say once that a new file was saved but not opened"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5332"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5332"
refined: false
hitl: false
risk: low
severity: P3
---

# Say once that a new file was saved but not opened

Proof: `tools/editor-vscode-test/test/new-board-hosts.test.ts`, `packages/host-vscode/test/open-created.test.ts`.

## Acceptance

- [ ] The message names the file once and tells the person to open it from Files.
- [ ] A file list that cannot be read does not stop the new file from opening.
- [ ] A closed project shows no message over the next one.
- [ ] VS Code says that a new file was saved when it does not open.
