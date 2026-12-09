---
id: 133
type: bug
title: "Refresh consumers after partially successful curation publication"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4493"
tracker_status: done
status: done
hitl: false
risk: high
---

# Refresh consumers after partially successful curation publication

## Description

A TST write followed by failed GPH export leaves published false, so the warm board keeps stale pixels; recovering only GPH does not repair it.

## Acceptance Criteria

Verify: Report durable per-file publication effects even when the group stops, and refresh affected mounted consumers without claiming overall success.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S7: `packages/editor-ui/src/tileset-curation-panel.tsx:183–186; packages/editor-model/src/tileset-curation.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4493
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Per-file write receipts set `published` even when a later file fails, and the recovery lock is retained for unwritten targets: `packages/editor-model/src/tileset-curation.ts:661-677`. The panel reports every reviewed non-unchanged file to `onPublished`: `packages/editor-ui/src/tileset-curation-panel.tsx:216-219`.
- Covering tests: `packages/editor-model/test/tileset-curation.test.ts:1119` and `packages/editor-ui/test/tileset-curation-panel.test.ts:629` (publication callbacks asserted at `:668`). `node --test` -> 58 pass, 0 fail (1555.5 ms) and 25 pass, 0 fail (1225.5 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4493 closed as completed the same day. No product code change was required.
