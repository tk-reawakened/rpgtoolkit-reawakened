---
id: 65
type: bug
title: "Saved native scene references disappear behind unsaved versions"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4424"
tracker_status: done
status: done
hitl: false
risk: high
---

# Saved native scene references disappear behind unsaved versions

## Description

Parsed scenes are keyed only by path, so an unsaved version overwrites the saved parse and both snapshots are scanned as the last version.

## Acceptance Criteria

A saved use removed only in the unsaved buffer remains reported with saved origin and protects recovery.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4424
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R22 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:127–130,278` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Each snapshot keeps its origin (`saved`/`unsaved`): `packages/editor-model/src/tileset-curation-impact.ts:7`, and saved `.tkrtle` references resolve through their own snapshot identity at `:115-126` instead of a same-path unsaved version.
- Covering test: `packages/editor-model/test/tileset-curation-impact.test.ts:146` — "preserves saved and unsaved same-path scene references with their own origins". `node --test packages/editor-model/test/tileset-curation-impact.test.ts` -> 9 pass, 0 fail (672.9 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4424 closed as completed the same day. No product code change was required.
