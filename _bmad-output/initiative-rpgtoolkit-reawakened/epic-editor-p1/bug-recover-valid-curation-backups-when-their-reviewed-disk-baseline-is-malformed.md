---
id: 168
type: bug
title: "Recover valid curation backups when their reviewed disk baseline is malformed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4528"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Recover valid curation backups when their reviewed disk baseline is malformed

## Description

A reviewed repair can fail to save against malformed disk bytes. Recovery currently opens that baseline first and loses access to the valid backed-up buffer.

## Acceptance Criteria

- Recover the valid backup with old exact discard authority revoked; preserve its guarded pending state and permit explicit fresh repair.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4528
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/document-backup.ts:125–137`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/host-vscode/test/tileset-curation-host.test.ts:312` ("malformed reviewed baseline recovers valid backup bytes and revokes old exact discard authority (#4528)") asserts the valid backup survives, `authorityExactAtBackup == false`, the conflict stays guarded, and malformed disk bytes are not overwritten.
- `node --test packages/host-vscode/test/tileset-curation-host.test.ts`: 18 pass, 0 fail (525 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4528 closed as completed the same day. No product code change was required.
