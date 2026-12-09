---
id: 119
type: bug
title: "Report durable curation publication before pane refresh"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4479"
tracker_status: done
status: done
hitl: false
risk: high
---

# Report durable curation publication before pane refresh

## Description

A newer edit during the last save remains dirty correctly, but reopen refuses it and turns completed publication into an error, suppressing asset refresh.

## Acceptance Criteria

Verify: Return the durable result independently of reopening panes, preserve newer edits, and report refresh refusal separately.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L6: `packages/editor-model/src/tileset-curation.ts:549–558`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4479
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- `published` derives from per-file write receipts before any pane reopen: `packages/editor-model/src/tileset-curation.ts:661-662`; reopen failures become a separate `refreshWarning` and the saved result is reported as durable: `:681-717`.
- Covering test: `packages/editor-model/test/tileset-curation.test.ts:454`. `node --test packages/editor-model/test/tileset-curation.test.ts` -> 58 pass, 0 fail (1555.5 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4479 closed as completed the same day. No product code change was required.
