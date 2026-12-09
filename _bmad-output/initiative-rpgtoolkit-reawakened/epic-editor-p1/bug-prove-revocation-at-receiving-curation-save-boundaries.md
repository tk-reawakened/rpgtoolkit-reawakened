---
id: 157
type: bug
title: "Prove revocation at both receiving curation Save authority boundaries"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4517"
tracker_status: done
status: done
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

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Receiver-entry revocation: `packages/editor-model/test/checkpoint-groups.test.ts:122` — "curation rechecks the reviewed owner after durable write intent" revokes during durable intent and asserts zero receiving-write calls, no write receipt and unchanged disk bytes.
- Post-unchanged-Before-read revocation: `packages/editor-model/test/document-history.test.ts:843` — "receiving boundary refuses a curation write whose open revision changed after the persisted Before read" mutates the model inside the second guard, then asserts zero storage writes, unchanged disk and the retained accepted buffer.
- `node --test packages/editor-model/test/checkpoint-groups.test.ts`: 58 pass, 0 fail (554 ms).
- `node --test packages/editor-model/test/document-history.test.ts`: 61 pass, 0 fail (646 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4517 closed as completed the same day. No product code change was required.
