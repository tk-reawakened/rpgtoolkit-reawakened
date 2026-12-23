---
id: 168
type: bug
title: "Keep every field of a run setup, and report its failures"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5303"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5303"
refined: false
hitl: false
risk: low
severity: P3
---

# Keep every field of a run setup, and report its failures

Proof: `packages/editor-ui/test/run-view.test.ts`, `packages/editor-ui/test/shell.test.ts`, `packages/editor-model/test/launch.test.ts`.

## Acceptance

- [ ] Saving a setup keeps its folder, seed and fixture id, and Save and run uses them.
- [ ] A folder that cannot be listed is not called empty, and a setup keeps what it names there.
- [ ] A write that throws after Cancel is reported, and a saved setup does not clear a run's refusal.
- [ ] The package review warns of links only where the host cannot report them.
