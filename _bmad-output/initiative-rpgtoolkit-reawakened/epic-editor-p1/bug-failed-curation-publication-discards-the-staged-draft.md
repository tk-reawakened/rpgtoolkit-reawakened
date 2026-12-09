---
id: 55
type: bug
title: "Failed curation publication discards the staged draft"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4414"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Failed curation publication discards the staged draft

## Description

Confirmation clears panes and draft Undo/Redo before checking the publication result. Even a failed first target loses the staged draft.

## Acceptance Criteria

Retain a readonly failed draft and receipts, invalidate old approval, and permit fresh reviewed recovery or explicit discard.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4414
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R11 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:470–479` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation.ts:636-672` retains the draft and its publication lineage when publication fails, keeping the staged changes for reviewed recovery.
- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:794` (*failed publication retains the draft and permits a fresh recovery review*) — 1 pass, 0 fail; whole file 25 pass, 0 fail (1.27 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4414 closed as completed the same day. No product code change was required.
