---
id: 128
type: bug
title: "Guard browser recovery dismissal and receiving lifetime"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4488"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Guard browser recovery dismissal and receiving lifetime

## Description

Escape closes the dialog without registered cancellation and leaves raw-port confirmation authority alive, allowing invisible writes after dismissal.

## Acceptance Criteria

Verify: Intercept native cancel, dispatch guarded cancellation, and bind authority to the dialog lifetime; prove no hidden publication.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S2: `packages/host-web/src/workbench.ts:1125–1137,1145–1147`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4488
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
