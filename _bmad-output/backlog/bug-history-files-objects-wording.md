---
id: 184
type: bug
title: "History names the checkpoint an error is about, and objects name a running save"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5362"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5362"
refined: false
hitl: false
risk: low
severity: P3
---

# History names the checkpoint an error is about, and objects name a running save

Proof: `packages/editor-ui/test/document-history-view.test.ts`, `packages/editor-model/test/linked-file-commands.test.ts`, `packages/editor-ui/test/board-view.test.ts`, `tools/browser/tests/editor-workbench-chrome.spec.ts`.

## Acceptance

- [ ] A late error names its checkpoint, by name or by time.
- [ ] An error goes when another History list is chosen.
- [ ] Object commands say that a save is in progress.
- [ ] A tile painted back before a slow host has answered is painted.
- [ ] A menu in a very small window stays in view and scrolls.
