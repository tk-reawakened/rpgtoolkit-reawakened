---
id: 175
type: bug
title: "Open the RPGCode reference in distraction-free and read-only programs"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5313"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5313"
refined: false
hitl: false
risk: low
severity: P3
---

# Open the RPGCode reference in distraction-free and read-only programs

Proof: `packages/editor-ui/test/program-view.test.ts`, `tools/browser/tests/editor-program.spec.ts`.

## Acceptance

- [ ] Help opens the reference in distraction-free mode, and ends that mode.
- [ ] In a read-only program a command can be chosen and its help read; nothing can be inserted.
