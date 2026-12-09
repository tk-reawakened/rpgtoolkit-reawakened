---
id: 63
type: bug
title: "Native inverse retains a used copy but removes its membership and slots"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4422"
tracker_status: done
status: done
hitl: false
risk: high
---

# Native inverse retains a used copy but removes its membership and slots

## Description

Refusing copied-tile deletion leaves the palette inverse, which removes ownership and tombstones allocations still required by the surviving tile’s consumers.

## Acceptance Criteria

For a new consumer, changed copy, or missing receipt, retain file, membership, and allocations together.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4422
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R20 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:212–219` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation-recovery.ts:235-243` refuses removal when a native consumer still needs the copied tile, keeping tile, membership and allocations together.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:392` (*native inverse preserves interleaved members and retains a modified copied-tile dependency*) — 1 pass, 0 fail; whole file 24 pass, 0 fail (0.49 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4422 closed as completed the same day. No product code change was required.
