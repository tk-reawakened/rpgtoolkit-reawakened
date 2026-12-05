---
id: 159
type: bug
title: "Test native insertion semantics without pinning incidental quote or error wording"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4519"
tracker_status: in-progress
hitl: false
risk: low
---

# Test native insertion semantics without pinning incidental quote or error wording

## Description

Negative controls exposed assertions that fail for permitted new-record quote styles and for a different located overflow rejection even though the operation is still safely refused. Existing-source quote preservation is normative, but docs/spec/editor/tileset-curation.md:64 permits new records to use local style and does not freeze one error phrase. Evidence: native negative ledger controls for newly inserted member/slot quotes and overflow, native-data/test/tileset-edit.test.ts:184-208,278. Compare untouched source bytes independently of new node spelling, assert inserted identities/allocations and located refusal, and use mutations that actually violate those outcomes.

## Acceptance Criteria

- New inserted records are checked by identity and allocation, while untouched source bytes remain exact.
- Permitted new-record quote variants and equivalent located overflow refusals do not fail the tests.
- Mutations that actually lose identities, allocations or overflow refusal fail the corresponding assertions.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4519
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
