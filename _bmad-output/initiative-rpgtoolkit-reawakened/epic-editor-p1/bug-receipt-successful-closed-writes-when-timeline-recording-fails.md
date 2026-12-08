---
id: 118
type: bug
title: "Receipt successful closed writes when timeline recording fails"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4478"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Receipt successful closed writes when timeline recording fails

## Description

A successful target write followed by a timeline error is reported as a failed write, losing creation provenance and requiring adoption of the curator’s own copy.

## Acceptance Criteria

Verify: Keep the successful target receipt; report the timeline warning separately. Prove recovery still recognizes genuine creation.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L5: `packages/editor-model/src/workspace.ts:720–728`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4478
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
