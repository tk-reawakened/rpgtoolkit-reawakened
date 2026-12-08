---
id: 157
type: bug
title: "Prove revocation at both receiving curation Save authority boundaries"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4517"
tracker_status: in-progress
hitl: false
risk: medium
---

# Prove revocation at both receiving curation Save authority boundaries

## Description

Existing tests can remain green when either late receiving Save authority check is removed: the checkpoint test revokes at durable intent before entering the receiver, and the document history order log omits the intervening read while its guard always succeeds. Evidence: d8d6f3e204, checkpoint-groups.test.ts:122-162, document-history.test.ts:544-574; independent verification-gap review. Add deterministic receiver-entry and post-unchanged-Before-read revocations, assert unchanged disk/no receipt/retained accepted buffer, and execute targeted negative controls for each guard.

## Acceptance Criteria

- Revocation at receiver entry and after an unchanged Before read independently stops storage.
- Each case preserves disk bytes and the accepted buffer without recording a write receipt.
- Targeted removal of each late guard makes the corresponding assertion fail.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4517
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
