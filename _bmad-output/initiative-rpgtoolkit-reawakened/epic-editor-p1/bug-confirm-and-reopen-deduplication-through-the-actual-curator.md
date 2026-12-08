---
id: 142
type: bug
title: "Confirm and reopen deduplication through the actual curator"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4502"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Confirm and reopen deduplication through the actual curator

## Description

Real host journeys never confirm deduplication, and unit coverage bypasses the confirmation/publication path.

## Acceptance Criteria

Verify: Use duplicate fixtures to review, confirm, reopen, and assert first survivor, residue and affected board reference without rewriting that reference.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A4: `tools/browser/tests/editor-tileset-curation.spec.ts:175–199`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4502
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
