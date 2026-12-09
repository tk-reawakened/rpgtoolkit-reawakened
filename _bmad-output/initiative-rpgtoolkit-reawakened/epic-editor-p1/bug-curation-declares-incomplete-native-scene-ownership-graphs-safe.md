---
id: 70
type: bug
title: "Curation declares incomplete native scene ownership graphs safe"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4429"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curation declares incomplete native scene ownership graphs safe

## Description

The scanner filters to affected identities before checking scene tile ownership and terrain links, accepting a graph the scene compiler refuses.

## Acceptance Criteria

Refuse unowned tile and unresolved terrain references before affected-use filtering, including unrelated scene references.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4429
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R27 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:295–311` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Schema-valid scenes with unowned tile or missing terrain references are collected and exposed so incomplete ownership graphs are not declared safe: `packages/editor-model/src/tileset-curation-impact.ts:286-310`.
- Covering test: `packages/editor-model/test/tileset-curation-impact.test.ts:159` — "locates schema-valid scenes with unowned tile and missing terrain references". Whole file 9 pass, 0 fail (672.9 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4429 closed as completed the same day. No product code change was required.
