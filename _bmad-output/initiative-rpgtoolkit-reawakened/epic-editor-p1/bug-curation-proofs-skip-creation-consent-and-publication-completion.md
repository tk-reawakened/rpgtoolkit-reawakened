---
id: 86
type: bug
title: "Curation proofs skip creation consent and publication completion"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4445"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Curation proofs skip creation consent and publication completion

## Description

The browser proof exports to a new `curation-export-16.gph`, then clicks Confirm without checking the non-atomic creation acknowledgement. The button must remain disabled for this new target, so none of the export round-trip assertions run. The packaged partial-publication proof similarly omits this acknowledgement for its new GPH. Check each required consent in the corresponding review and wait for successful publication or the intended refusal before reading backing bytes.

## Acceptance Criteria

Acknowledge each new-file review explicitly and await successful publication or the intended refusal before reading persisted output.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4445
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/browser/tests/editor-tileset-curation.spec.ts:184-191` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
