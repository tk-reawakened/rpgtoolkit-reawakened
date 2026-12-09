---
id: 146
type: bug
title: "Exercise compact curator commands using real keyboard navigation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4506"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Exercise compact curator commands using real keyboard navigation

## Description

Programmatic focus does not prove the compact curator is reachable by Tab; keyboard presses occur outside the curator.

## Acceptance Criteria

Verify: Tab to a visible curator control at compact width and activate a registered action with an observable draft change.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A8: `tools/browser/tests/editor-tileset-curation.spec.ts:185–189`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4506
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `d8d6f3e20`, carried in PR #4473.

- Real keyboard navigation at compact width: `tools/browser/tests/editor-tileset-curation.spec.ts:205-214` sets a 640×900 viewport, presses `Tab` up to 80 times until the Deduplicate control is `document.activeElement`, asserts it is in the viewport, then presses `Enter` to run the registered action and observes the draft change (Tile 4 removed) with `Undo` restoring it.
- CI-gated: run [48398299277](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48398299277) at `2068fc808`, job `browser (editor-web)` 148650439820 success, log `editor-tileset-curation.spec.ts:160:1 › browser host curates real legacy tilesets… (26.5s)`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4506 closed as completed the same day. No product code change was required.
