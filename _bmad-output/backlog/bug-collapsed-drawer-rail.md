---
id: 145
type: bug
title: "Collapsed drawers clip their buttons"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5003"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5003"
refined: false
hitl: false
risk: low
severity: P1
---

# Collapsed drawers clip their buttons

Proof: `tools/browser/tests/editor-drawer-rail.spec.ts`.

## Acceptance

- [ ] A collapsed left drawer shows one whole icon each for Game, Files, Tests, New and Refresh.
- [ ] A collapsed right drawer shows one whole icon for Tileset.
- [ ] The expanded drawer keeps its contents.
