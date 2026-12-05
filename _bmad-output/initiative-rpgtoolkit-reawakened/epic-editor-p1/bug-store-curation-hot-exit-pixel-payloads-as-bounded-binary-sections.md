---
id: 169
type: bug
title: "Store curation hot-exit pixel payloads as bounded binary sections"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4529"
tracker_status: in-progress
status: in-progress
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
