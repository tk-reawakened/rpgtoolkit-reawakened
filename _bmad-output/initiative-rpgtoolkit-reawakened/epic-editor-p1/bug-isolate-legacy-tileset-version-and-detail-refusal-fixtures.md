---
id: 161
type: bug
title: "Isolate legacy tileset version and detail refusal fixtures"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4521"
tracker_status: in-progress
hitl: false
risk: low
---

# Isolate legacy tileset version and detail refusal fixtures

## Description

Wrong-version fixtures also use the wrong detail for their extension; independently removing version checks remains green. Evidence: tileset-curation-legacy.test.ts:87-96 and isolated negative ledger. Use independently valid parser inputs to prove each consumer-visible refusal, or document redundant checks if a combination is impossible; do not manufacture impossible states.

## Acceptance Criteria

- The named consumer-visible outcome is asserted against realistic input or serialized output, not an unrelated immutable snapshot.
- A targeted behavior-breaking mutation fails the intended assertion; the restored focused test passes in under one second.
- Redundant internal refusal paths are not misreported as missing consumer protection.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4521
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
