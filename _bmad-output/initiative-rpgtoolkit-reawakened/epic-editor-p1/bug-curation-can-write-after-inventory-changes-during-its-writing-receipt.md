---
id: 48
type: bug
title: "Curation can write after inventory changes during its writing receipt"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4407"
tracker_status: done
status: done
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

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/checkpoint-groups.ts:1152-1162` persists the `writing` receipt, then re-requires curation authority and runs the post-intent guard before the target write.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:468` (*late inventory consumers found after the writing receipt block curation mutation*) — 1 pass, 0 fail; whole file 57 pass, 0 fail (0.54 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4407 closed as completed the same day. No product code change was required.
