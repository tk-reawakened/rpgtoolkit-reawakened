---
id: 136
type: bug
title: "Choose the intended protected file in checkpoint recovery"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4496"
tracker_status: done
status: done
hitl: false
risk: high
---

# Choose the intended protected file in checkpoint recovery

## Description

A checkpoint protecting two tilesets always routes to the first protected path, even when History was opened for the second.

## Acceptance Criteria

Verify: Default document History to its active protected path and offer an explicit protected-file picker in project recovery.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S10: `packages/host-vscode/src/history-command.ts:34–43; animation-commands.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4496
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `d8d6f3e20` (*fix(editor): harden curation recovery and receiving lifetimes*), carried in PR #4473.

- Route selection prefers the active document: `packages/host-vscode/src/history-command.ts:26-48`, with `preferredPath` ordered first at `:37` before the first protected path is chosen.
- The multi-file picker is explicit: `packages/host-vscode/src/animation-commands.ts:70-74` lists `checkpointCurationPaths` and re-routes with the chosen path.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:698` ("Project recovery asks which protected file to review in a multi-file checkpoint") asserts the picker offers `[Tiles/, Tiles/Other.tst]` and opens `history-review` for `Tiles/Other.tst`. `node --test packages/host-vscode/test/tileset-curation-host.test.ts` -> 18 pass, 0 fail (511.5 ms). Additional single-document routing: `history-command.test.ts:184`; `node --test packages/host-vscode/test/history-command.test.ts` -> 7 pass, 0 fail (455.0 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4496 closed as completed the same day. No product code change was required.
