---
id: 176
type: bug
title: "Prove recovered-buffer discard stops when its curator closes during the disk read"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4536"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Prove recovered-buffer discard stops when its curator closes during the disk read

## Description

Current tests complete recovered discard with a live receiver and would still pass if ordinary Revert replaced the guarded receiving path.

## Acceptance Criteria

- Dispatch discard-accepted through the provider, pause its disk read, revoke the curator, and retain both recovered bytes and pending guard. Ordinary Revert substitution must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4536
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/document-backup.ts:291–295`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/host-vscode/test/history-lifecycle.test.ts:711` ("closing the provider curator during recovered discard's disk read retains its bytes and guard (#4536)") pauses the disk read, disposes the receiver, then asserts no discard result reply, the accepted revision still guarded, and unchanged disk bytes.
- `node --test packages/host-vscode/test/history-lifecycle.test.ts`: 70 pass, 0 fail (638 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4536 closed as completed the same day. No product code change was required.
