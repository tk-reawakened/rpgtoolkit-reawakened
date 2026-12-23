---
id: 179
type: bug
title: "Drawer rail menus open where there is room, and its buttons fit a finger"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5316"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5316"
refined: false
hitl: false
risk: low
severity: P3
---

# Drawer rail menus open where there is room, and its buttons fit a finger

Proof: `tools/browser/tests/editor-drawer-rail.spec.ts`, `packages/editor-ui/test/workbench-rail.test.ts`.

## Acceptance

- [ ] A menu opens below its button while there is room, else above it, else beside it with a scroll bar.
- [ ] A browser without anchored popovers draws the whole menu.
- [ ] The rail does not claim to be a toolbar, and its buttons are 44 px on a touch screen.
