---
id: 75
type: bug
title: "Loose scene views expose curation without a host callback"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4434"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Loose scene views expose curation without a host callback

## Description

The availability guard distinguishes null but not undefined, exposing curation in a loose scene whose host does not provide the callback.

## Acceptance Criteria

Exercise loose-scene host UI without a curation callback and keep the action unavailable.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4434
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R33 is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/terrain-scene-view.tsx, curation callback availability` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

The guard is `packages/editor-ui/src/terrain-scene-view.tsx:388`: the curator selector and Curate control render only when `onCurateTileset` is neither `undefined` nor `null`. The native brush section itself (`terrain-scene-view.tsx:374`) renders for any loose scene with a native brush port or a host callback.

`packages/editor-ui/test/terrain-scene-loose-curation.test.ts` mounts the view with a curation port and a non-null native brush port, then with the callback omitted, explicit `undefined` and explicit `null`; each case asserts the `Native tileset to curate` selector and its `[data-command="terrain.curateNativeTileset"]` control are absent. A fourth case supplies the callback and asserts both appear.

- `node --test packages/editor-ui/test/terrain-scene-loose-curation.test.ts` -> 4 pass, 0 fail (0.55 s).
- Negative control: deleting the render guard at `:388` makes the three no-callback cases fail (`AssertionError: no curator selector is offered without a host callback`); restored, all four pass. Removing only the callback terms from `canCurate`/`curate` (`:279-280`) stays green because `curationCandidatePath` is only set through the guarded selector — observable contract is the render guard.
- `pnpm typecheck` pass (6.6 s); `pnpm lint` pass (45.3 s).

## Merge record

Guard delivered by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08). Regression proof in PR #4913 on `test/4434-loose-scene-curation` (proof-only, not merged). Issue #4434 closed as completed on this evidence.
