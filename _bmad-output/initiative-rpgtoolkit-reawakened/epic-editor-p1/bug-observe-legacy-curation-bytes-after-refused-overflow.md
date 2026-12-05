---
id: 163
type: bug
title: "Observe legacy curation bytes after refused overflow"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4523"
tracker_status: in-progress
hitl: false
risk: low
---

# Observe legacy curation bytes after refused overflow

## Description

The boundary test observes frozen tileCount/changed snapshots, so a mutation that pushes a tile before returning overflow refusal stays green. Evidence: tileset-curation-legacy.test.ts:191-204 and the negative ledger. Compare serialized draft bytes before/after refusal and prove a partial mutation is detected, keeping the case below one second.

## Acceptance Criteria

- The named consumer-visible outcome is asserted against realistic input or serialized output, not an unrelated immutable snapshot.
- A targeted behavior-breaking mutation fails the intended assertion; the restored focused test passes in under one second.
- Redundant internal refusal paths are not misreported as missing consumer protection.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4523
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
