---
id: 162
type: bug
title: "Finish the left drawer: open sounds, Collapse All and focus"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5338"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5338"
refined: false
hitl: false
risk: low
severity: P2
---

# Finish the left drawer: open sounds, Collapse All and focus

Proof: `packages/editor-ui/test/shell.test.ts`, `tools/browser/tests/editor-left-drawer.spec.ts`.

## Acceptance

- [ ] The Game list marks an open sound.
- [ ] VS Code's Game view has Collapse All.
- [ ] Collapse All keeps the keyboard in the list, and folds both lists when the sidebar is hidden.
- [ ] The focus ring on the open file is visible in forced colours.
