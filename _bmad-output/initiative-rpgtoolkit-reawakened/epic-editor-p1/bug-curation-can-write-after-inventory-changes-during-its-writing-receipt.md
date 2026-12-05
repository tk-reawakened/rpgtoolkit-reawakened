---
id: 48
type: bug
title: "Curation can write after inventory changes during its writing receipt"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4407"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Curation can write after inventory changes during its writing receipt

## Description

Full authority validation precedes an awaited writing receipt. A new consumer during that await is not covered by the receiving target-only check.

## Acceptance Criteria

Inject a consumer after a receipt and at a queued open-document storage boundary; refuse the later write while preserving completed receipts.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4407
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R04 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:1040–1067` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
