---
id: 144
type: bug
title: "History shows late results beside the wrong version"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5284"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5284"
refined: false
hitl: false
risk: low
severity: P3
---

# History shows late results beside the wrong version

Proof: `packages/editor-ui/test/document-history-view.test.ts`.

## Acceptance

- [ ] A comparison, report, review or error that arrives after another version is chosen does not change what is shown for it.
- [ ] A restore that fails after another version is chosen names the file.
- [ ] A file a restore kept is not described as missing.
- [ ] Switching documents in Project or Checkpoints drops only the confirmation.
- [ ] The empty and error states, and BASIC DEMO in dark mode, are checked in a browser.
