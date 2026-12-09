---
id: 131
type: bug
title: "Bind shelf curation to the game currently being browsed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4491"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Bind shelf curation to the game currently being browsed

## Description

On a non-board tab in game B the shelf switches layout/session but retains game A’s curation port; the palette also exposes a no-op command without a port.

## Acceptance Criteria

Verify: Resolve curation alongside the active shelf owner/layout and disable the registered command when unavailable.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S5: `packages/host-web/src/workbench.ts:1363; packages/editor-ui/src/shell.tsx:178`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4491
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed on `origin/main` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473, and proved by a regression test added on `test/4484-4491-4492-proofs`.

- `browserForPrimary` resolves `curationPort` per active primary path through `browserCurationPortForPath`, alongside the layout: `packages/editor-ui/src/shell.tsx:182-186`. The host supplies that resolver per shelf owner at `packages/host-web/src/workbench.ts:1391-1396`.
- Covering test: `packages/editor-ui/test/shell.test.ts` — "the inspector shelf resolves layout and curation port for the active game's non-board tab". It opens non-board program tabs in two games, switches the active tab, asserts the shelf lists game B's tileset, and with no port for B asserts the curator button is absent and the registered command is disabled with the reason "Choose a legacy tileset in a game with an available curator."
- Negative control: removing `curationPort: browserCurationPortForPath(primary)` from `browserForPrimary` fails the test with `AssertionError: no port means no shelf button` (`false !== true`). Restored, `node --test packages/editor-ui/test/shell.test.ts` passes 25/25 (2.8 s; the new test 100 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); the regression proof added on `test/4484-4491-4492-proofs` and issue #4491 closed as completed on 2026-12-09. No product code change was required.
