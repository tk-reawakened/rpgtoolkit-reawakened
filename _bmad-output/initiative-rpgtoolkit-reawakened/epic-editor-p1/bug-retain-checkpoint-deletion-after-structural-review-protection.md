---
id: 137
type: bug
title: "Retain checkpoint deletion after structural review protection"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4497"
tracker_status: done
status: done
hitl: false
risk: high
---

# Retain checkpoint deletion after structural review protection

## Description

The protected recovery branch removes Delete recovery group from older checkpoints.

## Acceptance Criteria

Verify: Keep the existing confirmed delete action while preserving the independent durable per-path protection marker.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S11: `packages/host-vscode/src/animation-commands.ts:63–71`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4497
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The protected recovery action list retains "Delete recovery group" and performs the confirmed delete through `groups.deleteGroup`, independently of the per-path protection marker: `packages/host-vscode/src/animation-commands.ts:80-88`.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:677` — "VS Code Project recovery sends a protected old named checkpoint to history review". `node --test packages/host-vscode/test/tileset-curation-host.test.ts` -> 18 pass, 0 fail (524.0 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4497 closed as completed the same day. No product code change was required.
