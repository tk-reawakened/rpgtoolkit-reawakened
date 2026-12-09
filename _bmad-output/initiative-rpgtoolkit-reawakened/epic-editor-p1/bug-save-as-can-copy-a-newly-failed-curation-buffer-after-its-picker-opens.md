---
id: 54
type: bug
title: "Save As can copy a newly failed curation buffer after its picker opens"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4413"
tracker_status: done
status: done
hitl: false
risk: high
---

# Save As can copy a newly failed curation buffer after its picker opens

## Description

Save As checks the source pending state only before the destination picker. A failed curated Save during the dialog can then be copied to another path.

## Acceptance Criteria

Introduce pending curation while the picker is open and prove no destination file is written.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4413
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R10 is within its existing acceptance scope.
- Review evidence: `workspace.ts:915–918` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/workspace.ts:370-371` re-checks the copy refusal after the Save As destination step returns, before writing.
- Covering test: `packages/editor-model/test/document-history.test.ts:1140` (*Save As rechecks a pending curation source after its destination dialog*) — 1 pass, 0 fail; whole file 61 pass, 0 fail (0.65 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4413 closed as completed the same day. No product code change was required.
