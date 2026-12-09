---
id: 182
type: bug
title: "Restore failed-publication curator discard interaction after exact Revert"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4542"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Restore failed-publication curator discard interaction after exact Revert

## Description

The joined UI and model verification fails the actual recovery discard interaction after the exact-Revert and pane-refresh corrections. The same run passed 159 other affected tests.

## Acceptance Criteria

- Preserve the consumer-visible discard interaction and the clean-state, stale-view and held-draft safety contracts.
- Pass the affected panel and model caller tests after the correction.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4542
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; joined verification `bg_1121`, `packages/editor-ui/test/tileset-curation-panel.test.ts:861–879`.
- Epic #1359 native sub-issue limit reached; this issue remains linked through the Project and plan.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:882` ("failed publication retains the draft and permits a fresh recovery review") drives a failed confirmation, asserts the retained draft is visibly marked and normal review/mutation are disabled, then refreshes recovery and completes a fresh recovery review. The previously failing joined case now passes.
- `node --test packages/editor-ui/test/tileset-curation-panel.test.ts` -> 29 pass, 0 fail (1366 ms); the panel and model caller tests both pass.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4542 closed as completed. No product code change was required.
