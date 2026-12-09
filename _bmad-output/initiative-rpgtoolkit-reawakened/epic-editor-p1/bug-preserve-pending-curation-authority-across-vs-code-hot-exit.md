---
id: 117
type: bug
title: "Preserve pending curation authority across VS Code hot exit"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4477"
tracker_status: done
status: done
hitl: false
risk: high
---

# Preserve pending curation authority across VS Code hot exit

## Description

A failed reviewed buffer is backed up without pending provenance. After restart, generic Keep Local then Save can publish it without fresh review.

## Acceptance Criteria

Verify: Persist pending group/edit provenance in the hot-exit backup and restore Save/Save As guards before exposing the adopted recovered model.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L4: `packages/editor-model/src/workspace.ts:295–307; packages/host-vscode/src/custom-editor.ts backup/recovery`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4477
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The hot-exit backup encodes pending curation provenance (`path`, `groupId`, `acceptedEditId`, `acceptedRevision`, accepted-buffer and reviewed-disk lengths, and whether authority was exact): `packages/host-vscode/src/document-backup.ts:14-45`.
- Decode validates that provenance, and recovery restores it while clearing exact authority when the model revision changed: `packages/host-vscode/src/document-backup.ts:66-124,206-229`.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:294` — "hot-exit backups retain pending curation provenance and decode ordinary backups as absent". `node --test packages/host-vscode/test/tileset-curation-host.test.ts` -> 18 pass, 0 fail (524.0 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4477 closed as completed the same day. No product code change was required.
