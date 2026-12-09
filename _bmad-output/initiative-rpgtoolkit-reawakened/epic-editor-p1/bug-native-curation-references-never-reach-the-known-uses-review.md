---
id: 61
type: bug
title: "Native curation references never reach the Known uses review"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4420"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Native curation references never reach the Known uses review

## Description

The scanner returns native scene, recipe, membership, and allocation references separately, but the session forwards only legacy knownUses.

## Acceptance Criteria

Assert native scene field and allocation locations in the public session review and actual host UI before confirmation.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4420
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R18 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:365; tileset-curation-impact.ts:323–325` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation.ts:462` merges native uses into the review's Known uses list, deduplicated with legacy uses.
- Covering test: `packages/editor-model/test/tileset-curation.test.ts:1100` (*animated-only native inventory copies exact standalone bytes and appends every cel after reserved slots*) and `packages/editor-model/test/tileset-curation-impact.test.ts:94` (*reports native scene legacy boundary use and non-Tiles native identity*) — 1 pass + 1 pass, 0 fail; files 58/58 and 9/9 pass (1.37 s / 0.33 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4420 closed as completed the same day. No product code change was required.
