---
id: 144
type: bug
title: "Prove saved brush reorder and isolated non-brush entry"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4504"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Prove saved brush reorder and isolated non-brush entry

## Description

The stamp is identical before/after reorder and the browser starts with a brush-compatible palette, so stale saved order and gated non-brush entry can pass.

## Acceptance Criteria

Verify: Reopen reversed membership with unchanged slots before fresh preparation; seed browser ordinary phase without managed palette and add it only for brush proof.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A6: `tools/editor-vscode-test/native-curation-journey.ts:106–113; tools/browser/tests/editor-tileset-curation.spec.ts:362–365`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4504
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `bd5af1f2e` (*fix(editor): retain curation guards and unrelated drafts*) and `1bf51670e`, carried in PR #4473. The issue has a CI-gated browser half and a packaged half that is not CI-executed (#4915).

- Saved brush reorder is reopened and compared with the pre-reorder slots: `tools/editor-vscode-test/native-curation-journey.ts:148-166` reads the saved brush before and after the reorder, asserts the saved tile order is reversed (`[RIGHT, LEFT]`) while `outputBinding.slots` equal the original slots, so a stale saved order cannot pass.
- Browser half seeds the ordinary phase without the managed palette and adds it only for the brush proof: `tools/browser/tests/editor-tileset-curation.spec.ts:517-525` installs `fixtures.ordinary`, runs the native copy proof, then installs `fixtures.managed` before `runManagedCurationBrushProof`.
- Browser CI evidence: run [48398299277](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48398299277) at `2068fc808`, job `browser (editor-web)` 148650439820 success, log `editor-tileset-curation.spec.ts:514:1 › browser native curation preserves animated copies and freshly stamps the saved managed brush (20.9s)`.
- Packaged lane: no workflow sets `TKR_VSCODE_CURATION_PROOF` — see #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4504 closed as completed the same day. No product code change was required.
