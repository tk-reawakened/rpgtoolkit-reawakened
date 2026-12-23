---
id: 143
type: bug
title: "Insert command acts on a selection that distraction-free mode hides"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5285"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5285"
refined: false
hitl: false
risk: low
severity: P3
---

# Insert command acts on a selection that distraction-free mode hides

Proof: `packages/editor-ui/test/program-view.test.ts`.

## Acceptance

- [ ] Insert command and Command help are off while the reference is not on screen.
- [ ] Their disabled reason names the next step: open the reference, or choose a command.
- [ ] Opening the reference in distraction-free mode shows it.
