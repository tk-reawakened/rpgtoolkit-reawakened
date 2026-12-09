---
id: 53
type: bug
title: "One game’s curator can discard another game’s failed buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4412"
tracker_status: done
status: done
hitl: false
risk: high
---

# One game’s curator can discard another game’s failed buffer

## Description

The snapshot lists every workspace pending buffer and discard-accepted does not check the checkpoint’s original game owner.

## Acceptance Criteria

Use two declared games in one workspace; each lists and can discard only its own failed buffer.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4412
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R09 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:536–539,562–567` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation.ts:496` filters listed recovery groups by the original owner, and `:154-155` refuses drafts from another game, so discard is scoped to the owning game.
- Covering test: `packages/editor-model/test/tileset-curation.test.ts:972` (*another game cannot list or discard an accepted failed curation buffer*) — 1 pass, 0 fail; whole file 58 pass, 0 fail (1.37 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4412 closed as completed the same day. No product code change was required.
