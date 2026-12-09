---
id: 122
type: bug
title: "Validate generated animation destinations before native copy publication"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4482"
tracker_status: done
status: done
hitl: false
risk: high
---

# Validate generated animation destinations before native copy publication

## Description

A directory at a newly generated TAN path is not checked before publishing a copied animated member; the later scene rebuild fails.

## Acceptance Criteria

Verify: Validate every newly generated path with existing output ownership resolution before capture and at publication; include directory and claim collisions.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding F3: `packages/editor-model/src/tileset-curation-native.ts:205–209`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4482
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Every expected generated path is validated before tile capture: `packages/editor-model/src/tileset-curation-native.ts:237-240`; every built output is validated again before publication: `:267-269`. The port contract covers filesystem-entry and scene-output claims: `:80-81`.
- Covering test: `packages/editor-model/test/tileset-curation-native.test.ts:271`. `node --test packages/editor-model/test/tileset-curation-native.test.ts` -> 8 pass, 0 fail (505.2 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4482 closed as completed the same day. No product code change was required.
