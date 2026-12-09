---
id: 57
type: bug
title: "Subset history restore is blocked by an unselected curated file"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4416"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Subset history restore is blocked by an unselected curated file

## Description

Protection is checked across the entire source checkpoint before applying the requested file selection. An unrelated protected file blocks a safe selected restore.

## Acceptance Criteria

Restore an unprotected file from a mixed checkpoint while leaving its unselected protected tileset unchanged.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4416
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R13 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:1242–1248` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/checkpoint-groups.ts:1373-1377` filters to the selected restore files before checking structural protection, so an unselected curated sibling no longer blocks a subset restore.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:545` (*only-selected restore ignores protected siblings in a mixed legacy group*) — 1 pass, 0 fail; whole file 57 pass, 0 fail (0.54 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4416 closed as completed the same day. No product code change was required.
