---
id: 188
type: bug
title: "Refuse curation discard when persisted bytes equal an unreceipted failed write"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4552"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Refuse curation discard when persisted bytes equal an unreceipted failed write

## Description and acceptance

Refuse before retiring the guard or reporting native Revert success when disk equals the exact unreceipted failed-write bytes. Preserve buffer and native dirty state; fresh review or a different valid persisted version must remain available.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4552
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/src/workspace.ts:1026–1032`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `packages/editor-model/test/document-history.test.ts:451` ("curation discard refuses matching failed-write bytes before retiring its pending guard") persists the exact attempted bytes while reporting a durability failure, then asserts discard refuses, the buffer/dirty state and guard are retained, and a fresh reviewed repair is required; discard to a different valid persisted version is still allowed.
- Implementation: `packages/editor-model/src/binary-document.ts:963,988` and `packages/editor-model/src/workspace.ts:420`.
- Same run: 119 pass, 0 fail (1478 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4552 closed as completed. No product code change was required.
