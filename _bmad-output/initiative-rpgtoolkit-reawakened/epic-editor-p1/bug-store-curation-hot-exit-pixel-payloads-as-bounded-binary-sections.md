---
id: 169
type: bug
title: "Store curation hot-exit pixel payloads as bounded binary sections"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4529"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Store curation hot-exit pixel payloads as bounded binary sections

## Description

Decimal arrays duplicate full before/accepted payloads into JSON; permitted large TST files can exceed V8 string limits and cannot be backed up.

## Acceptance Criteria

- Use binary payload sections, preserve released bare and held-text backups, and prove exact recovery plus bounded envelope overhead on a small deterministic fixture. No compatibility shim is required for unpublished BACKUP-2.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4529
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/document-backup.ts:25–33`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Binary sections round-trip exactly with bounded overhead: `packages/host-vscode/test/history-lifecycle.test.ts:1902` ("binary backups exactly round-trip reviewed sections with bounded overhead and read released formats (#4529)") round-trips document, accepted, reviewed and prior-unreceipted bytes, asserts `envelopeOverhead > 0 && < 512`, and decodes released v4, bare and held-text backups.
- Hot-exit provenance decode: `packages/host-vscode/test/tileset-curation-host.test.ts:294` ("hot-exit backups retain pending curation provenance and decode ordinary backups as absent").
- `node --test packages/host-vscode/test/history-lifecycle.test.ts`: 70 pass, 0 fail (638 ms). `node --test packages/host-vscode/test/tileset-curation-host.test.ts`: 18 pass, 0 fail (525 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4529 closed as completed the same day. No product code change was required.
