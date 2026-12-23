---
id: 183
type: bug
title: "Return goes to the control its own link was opened with, and link reasons are true"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5302"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5302"
refined: false
hitl: false
risk: low
severity: P3
---

# Return goes to the control its own link was opened with, and link reasons are true

Proof: `tools/browser/tests/editor-web-host.spec.ts`, `tools/browser/tests/editor-board-exits.spec.ts`, `packages/editor-model/test/linked-file-commands.test.ts`.

## Acceptance

- [ ] Two links followed from one file each return to their own control.
- [ ] A file the host cannot open is not blamed on its name.
- [ ] A move problem is not offered for fixing while the character cannot be edited.
