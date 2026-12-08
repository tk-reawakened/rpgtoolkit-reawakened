---
id: 162
type: bug
title: "Assert residue on the edited legacy curation draft"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4522"
tracker_status: in-progress
hitl: false
risk: low
---

# Assert residue on the edited legacy curation draft

## Description

The insertion/move/dedupe case checks residue on the untouched target, so dropping edited-draft residue does not fail this assertion. Another test covers residue, but this assertion is inert for its claimed operation. Evidence: tileset-curation-legacy.test.ts:103-119 and the negative ledger. Assert the published edited result preserves residue and prove dropping it fails that assertion.

## Acceptance Criteria

- The named consumer-visible outcome is asserted against realistic input or serialized output, not an unrelated immutable snapshot.
- A targeted behavior-breaking mutation fails the intended assertion; the restored focused test passes in under one second.
- Redundant internal refusal paths are not misreported as missing consumer protection.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4522
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
