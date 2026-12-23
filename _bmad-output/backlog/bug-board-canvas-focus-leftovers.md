---
id: 182
type: bug
title: "Dividers, held Space and moved sheet tiles keep the keyboard and the view right"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5291"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5291"
refined: false
hitl: false
risk: low
severity: P3
---

# Dividers, held Space and moved sheet tiles keep the keyboard and the view right

Proof: `tools/browser/tests/editor-workbench-chrome.spec.ts`, `tools/browser/tests/editor-artwork.spec.ts`, `packages/editor-ui/test/workbench-rail.test.ts`, `packages/editor-ui/test/board-view.test.ts`.

## Acceptance

- [ ] Hiding an inspector from its divider keeps the keyboard in the editor when no toggle is drawn.
- [ ] Moving selected sheet tiles with the keys shows the whole selection.
- [ ] A divider steps by one step from what is shown, and tells the size that is shown.
- [ ] A Space held down since another board does nothing.
