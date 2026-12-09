---
id: 64
type: bug
title: "Native inverse retires generated slots used by legacy consumers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4423"
tracker_status: done
status: done
hitl: false
risk: high
---

# Native inverse retires generated slots used by legacy consumers

## Description

Inverse eligibility checks only nativeUses by document path. A board’s generated.tst2 use does not protect the exact output slot being retired.

## Acceptance Criteria

Add a saved legacy consumer of an allocated slot and prove the dependent inverse is refused without changing its artwork.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4423
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R21 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:206–219` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation-recovery.ts:235-241` refuses retirement of generated slots still consumed by legacy or animated consumers.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:496` (*nested generated TAN is derived output but real TAN and still-slot consumers retain the native bundle*, assertions at 557 and 573) — 1 pass, 0 fail; whole file 24 pass, 0 fail (0.49 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4423 closed as completed the same day. No product code change was required.
