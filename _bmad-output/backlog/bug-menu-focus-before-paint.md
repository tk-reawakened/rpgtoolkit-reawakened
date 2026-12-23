---
id: 192
type: bug
title: "A menu has the keyboard as soon as it shows"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5371"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5371"
refined: false
hitl: false
risk: low
severity: P3
---

# A menu has the keyboard as soon as it shows

Proof: `packages/editor-ui/test/command-scope.test.ts`, `tools/browser/tests/editor-game-file-gone.spec.ts`.

## Acceptance

- [ ] The first item, or the current choice, has the keyboard before the menu is drawn.
- [ ] A key pressed as soon as the menu shows acts on the item it was meant for.
