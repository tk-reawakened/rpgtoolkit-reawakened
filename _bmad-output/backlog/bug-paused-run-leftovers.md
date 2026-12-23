---
id: 186
type: bug
title: "A focus change always reports the tick and state the game is at"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5333"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5333"
refined: false
hitl: false
risk: low
severity: P3
---

# A focus change always reports the tick and state the game is at

Proof: `tools/browser/tests/editor-run-paused.spec.ts`, `packages/host-vscode/test/run-status-text.test.ts`.

## Acceptance

- [ ] The paused-run test waits for the loop, not for time.
- [ ] A focus change after an advance without a report tells the current tick and hash.
- [ ] The VS Code status bar text for each run state has a test.
