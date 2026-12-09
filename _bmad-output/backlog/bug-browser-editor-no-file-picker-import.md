---
id: 111
type: bug
title: "Browser editor cannot import outside files in browsers without a file picker"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4881"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4881"
refined: false
hitl: false
risk: low
severity: P2
---

# Browser editor cannot import outside files in browsers without a file picker

In a browser without `window.showOpenFilePicker` (Firefox, Safari, Electron-based panes), `canPickFile` in `packages/host-web/src/dialogs.ts` is false, so the page declares no `pickFile` capability and a creator cannot bring art or sound from their computer into a project. Found by reading the code; not reproduced by hand.

Workaround: Download Project ZIP, add the files into their folders, then Import Project ZIP.

## Acceptance

With `showOpenFilePicker` removed, choosing an outside file copies it into its reserved folder. A unit test and a browser spec prove it.
