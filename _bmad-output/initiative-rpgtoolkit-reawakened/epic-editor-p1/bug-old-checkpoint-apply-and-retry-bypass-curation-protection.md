---
id: 50
type: bug
title: "Old checkpoint Apply and Retry bypass curation protection"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4409"
tracker_status: done
status: done
hitl: false
risk: high
---

# Old checkpoint Apply and Retry bypass curation protection

## Description

The generic executor rejects schema 4 but does not check protected target paths in older groups. An old same-count restore can replay without structural review.

## Acceptance Criteria

Protect a target after an older group was captured; generic Apply and Retry must refuse that target.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4409
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R06 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:867–874` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/checkpoint-groups.ts:964-970,1375-1377` refuses old checkpoint Apply/Retry and generic restores when a path is structurally protected by curation.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:163` (*curation protection survives group deletion and capture refuses over-cap or stale inputs*) — 1 pass, 0 fail; whole file 57 pass, 0 fail (0.54 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4409 closed as completed the same day. No product code change was required.
