---
id: 125
type: bug
title: "Editor UI: too much explanatory text in Game settings, Board settings and Tests"
parent: epic-board-authoring
covers: ["CAP-15", "CAP-18"]
after: []
assignee: ""
tracker_id: "#4999"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4999"
refined: false
hitl: false
risk: medium
severity: P1
---

# Editor UI: too much explanatory text in Game settings, Board settings and Tests

The original report covers Game settings, Board settings and Tests. In the 20 December audit, the About block was collapsed and the project fields no longer carried the original row notes. Movement keys still had instructions, Board settings explained resizing at length and Saved tests explained test-only folders by default.

## Acceptance

Review the [settings](../../docs/design/captures/ux-audit-2026-12-20/settings.jpg), [board](../../docs/design/captures/ux-audit-2026-12-20/board-settings.jpg) and [Tests](../../docs/design/captures/ux-audit-2026-12-20/tests.jpg) states. Keep controls and relevant state visible, move instructions into Help and use concise labels per #5233. Preserve keyboard binding, board dimensions, test scope and actionable errors.
