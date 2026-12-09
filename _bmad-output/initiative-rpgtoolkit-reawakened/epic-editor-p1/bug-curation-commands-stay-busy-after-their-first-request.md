---
id: 77
type: bug
title: "Curation commands stay busy after their first request"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4436"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curation commands stay busy after their first request

## Description

The request busy counter is incremented but not decremented, so later registered commands remain disabled. The real-model multi-step donor proof exposed the stalled command sequence.

## Acceptance Criteria

Run repeated real-model selection, transfer, review, and publication commands; each completed request releases busy state.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4436
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R35 is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx, request completion` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Busy state is released in `finally` and only for the current receiver: `packages/editor-ui/src/tileset-curation-panel.tsx:222-229` decrements `busyCount` and clears `busyRef` when `isReceivingCurrent()`, so a completed or rejected request no longer leaves the commands busy.
- Covering tests: `packages/editor-ui/test/tileset-curation-panel.test.ts:274` — "draft commands use the real session and cancellation preserves source bytes and history"; `:586` — "a rejected request surfaces the host error and keeps the curator usable". `node --test packages/editor-ui/test/tileset-curation-panel.test.ts` -> 25 pass, 0 fail (2468.0 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4436 closed as completed the same day. No product code change was required.
