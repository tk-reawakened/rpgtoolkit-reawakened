---
id: 157
type: bug
title: "Run says Running for a game that cannot start"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5331"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5331"
refined: false
hitl: false
risk: low
severity: P2
---

# Run says Running for a game that cannot start

Proof: `tools/browser/tests/editor-run-cannot-start.spec.ts` and `packages/core/test/engine-boot.test.ts`.

## Acceptance

- [ ] A run that cannot start, or can go no further, is shown as Failed with the reason.
- [ ] The state hash and saved state do not change.
