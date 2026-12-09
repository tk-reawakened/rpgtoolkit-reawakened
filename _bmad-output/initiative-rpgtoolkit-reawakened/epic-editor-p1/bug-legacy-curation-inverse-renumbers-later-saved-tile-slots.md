---
id: 62
type: bug
title: "Legacy curation inverse renumbers later saved tile slots"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4421"
tracker_status: done
status: done
hitl: false
risk: high
---

# Legacy curation inverse renumbers later saved tile slots

## Description

For recorded [A]→[A,B] and later saved [A,B,C], inverse emits [A,C], moving C from slot 3 to slot 2.

## Acceptance Criteria

Preserve the saved slot floor and original indices, including later append after deletion and maximum-count boundaries.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4421
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R19 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:277–281` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation-recovery.ts:333-339` preserves later saved legacy slots and refuses conflicting historical pixels during inverse.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:347,360` (*legacy inverse preserves the appended saved slot without any intervening edit*, *legacy inverse refuses an incompatible later slot but restores a compatible deletion*) — 2 pass, 0 fail; whole file 24 pass, 0 fail (0.49 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4421 closed as completed the same day. No product code change was required.
