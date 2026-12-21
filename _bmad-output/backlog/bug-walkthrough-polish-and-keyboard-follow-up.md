---
id: 126
type: bug
title: "Follow up on editor walkthrough polish and keyboard edge cases"
parent: none
covers: ["CAP-15", "CAP-18"]
after: []
assignee: ""
tracker_id: "#5232"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5232"
refined: false
hitl: false
risk: medium
severity: P2
---

# Follow up on editor walkthrough polish and keyboard edge cases

GitHub parent #5229. The [browser audit](../../docs/design/browser-editor-audit-2026-12-20.md) also shows the Game settings row taking excess height. The remaining checks come from the earlier review.

## Acceptance

- [ ] Keep Game Settings at standard navigator row height (`game-view.tsx` / `.tkr-game-settings`). Proof: it does not consume unused column height or crowd out file groups.
- [ ] Keep keyboard selection and the draw cursor visible as a tileset scrolls (`tileset-sheet-view.tsx`, `tileset-overview.tsx`). Proof: arrows or End crossing the viewport edge reveal the active tile or pixel without changing zoom.
- [ ] Do not paint behind a Board canvas picker (`board-canvas.tsx`). Proof: Space during player-start picking cannot edit a tile via the current tool.
- [ ] Keep the bottom resize maximum aligned with its rendered height (`tileset-browser.css`, `workbench.tsx`). Proof: after growing to the visible limit in a short workbench, one shrink step immediately reduces the actual height.
- [ ] Restore focus when Enter or Escape hides a contextual inspector from its divider (`shell.tsx`). Proof: focus reaches the inspector toggle instead of dropping to the document body.
