---
id: 110
type: bug
title: "Browser editor cannot create or reopen a project in browsers without a folder picker"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4880"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4880"
refined: false
hitl: true
risk: medium
severity: P1
---

# Browser editor cannot create or reopen a project in browsers without a folder picker

In a browser without `window.showDirectoryPicker` (Firefox, Safari, Electron-based panes), **New project…** refuses (`packages/host-web/src/new-project.ts`, `reason: "unsupported"`) and **Open project folder** returns nothing (`openWebProject` in `packages/host-web/src/index.ts`). The only other route is a `.gam` session copy, which is lost when the page closes.

## Acceptance

With `showDirectoryPicker` removed, a creator can create a project, reopen it after a reload, and export it. A unit test and a browser spec prove it.

## Open owner decisions

Whether an ADR is needed; how browser-storage projects are named, listed and deleted; how creators get files out; how eviction risk is handled.
