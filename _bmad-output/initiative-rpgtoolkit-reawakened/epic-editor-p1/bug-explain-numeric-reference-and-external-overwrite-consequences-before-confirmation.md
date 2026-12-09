---
id: 138
type: bug
title: "Explain numeric-reference and external-overwrite consequences before confirmation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4498"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Explain numeric-reference and external-overwrite consequences before confirmation

## Description

Acknowledgments say references may change and creation is non-atomic without explaining untouched numeric references may become invalid or a racing external file can be overwritten.

## Acceptance Criteria

Verify: Put the concrete consequences beside the fresh required acknowledgments, in plain game-author language.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S12: `packages/editor-ui/src/tileset-curation-panel.tsx:312`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4498
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `d8d6f3e20` (*fix(editor): harden curation recovery and receiving lifetimes*), carried in PR #4473.

- Both consequences sit beside the fresh acknowledgments in plain author terms: `packages/editor-ui/src/tileset-curation-panel.tsx:351` — "I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid." and "I understand an external file created at this path during creation can be overwritten."
- CI-gated browser assertions: `tools/browser/tests/editor-tileset-curation.spec.ts:223` (numeric-reference label visible in review), `:315` and `:369` (external-overwrite label checked before creation/export). Run [48398299277](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48398299277) at `2068fc808`, job `browser (editor-web)` 148650439820 success, log `editor-tileset-curation.spec.ts:160:1 › browser host curates real legacy tilesets… (26.5s)`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4498 closed as completed the same day. No product code change was required.
