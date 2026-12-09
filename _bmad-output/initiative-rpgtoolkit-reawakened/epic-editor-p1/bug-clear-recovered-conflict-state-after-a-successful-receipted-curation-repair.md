---
id: 179
type: bug
title: "Clear recovered conflict state after a successful receipted curation repair"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4539"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Clear recovered conflict state after a successful receipted curation repair

## Description

saveReviewed delegates to the binary model without clearing the recovery wrapper’s pending/conflict state after a successful repair write, causing native Save to reject durable success.

## Acceptance Criteria

- Recover, explicitly review repair of malformed disk, publish and receipt it, and observe truthful native clean/conflict state without discarding newer edits.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4539
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/document-backup.ts:297–299`.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `packages/host-vscode/test/history-lifecycle.test.ts:938` ("successful receipted repair clears recovered conflict while preserving a newer edit (#4539)") recovers from a backup, fails a receipt, asserts the recovery conflict and pending guard survive, then publishes and receipts the repair and asserts the native conflict clears while the newer edit is preserved.
- `packages/host-vscode/src/document-backup.ts` clears the recovery wrapper's pending/conflict state after the receipted repair.
- Same run: 88 pass, 0 fail (619 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4539 closed as completed. No product code change was required.
