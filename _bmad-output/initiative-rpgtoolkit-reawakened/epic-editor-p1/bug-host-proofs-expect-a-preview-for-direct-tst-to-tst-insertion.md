---
id: 80
type: bug
title: "Host proofs expect a preview for direct TST-to-TST insertion"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4439"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Host proofs expect a preview for direct TST-to-TST insertion

## Description

Both host proofs wait for an `Insertion preview` after inserting from CURATION_B into CURATION_A, which are both version-20 TSTs. The model stages TST-to-TST immediately; only TST-to-ISO and GPH import set `insertionLabels`. Both proofs stop at this wait before demonstrating publication or native coverage. Assert immediate draft insertion in the TST-to-TST case and retain the explicit preview assertions in the ISO and GPH cases.

## Acceptance Criteria

Choose the donor explicitly, verify immediate staged insertion pixels and undo/cancel, and reserve pre-insertion preview assertions for GPH and TST-to-ISO.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4439
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-proof.ts:94-98` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
