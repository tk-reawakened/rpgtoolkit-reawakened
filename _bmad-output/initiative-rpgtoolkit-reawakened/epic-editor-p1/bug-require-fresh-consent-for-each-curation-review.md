---
id: 41
type: bug
title: "Require fresh consent for each curation review"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4400"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Require fresh consent for each curation review

## Description

Acknowledgements from an earlier proposal remain checked when a new immutable review is presented.

## Acceptance Criteria

Verify: A changed or recovery proposal clears every required acknowledgement; no publication occurs until the new review is explicitly acknowledged.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4400
- Integration correction within #1730.
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
- Delivery: merged [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

The guard is `packages/editor-ui/src/tileset-curation-panel.tsx:210-215`: when a response's review identity differs from the one the panel last saw, all three acknowledgement flags are reset before the new review renders, and `canConfirm` requires each acknowledgement the new review demands.

- `packages/editor-ui/test/tileset-curation-panel.test.ts` — *a fresh review clears the previous review's acknowledgements and blocks confirmation*: acknowledge review A, request review B through the panel, assert every checkbox is unchecked, assert Confirm is disabled, assert clicking it dispatches no `confirm`, then re-acknowledge and assert it enables.
- The test passes in 12 ms (whole file: 26 pass, 0 fail, 1.23 s).
- Negative control: deleting the reset block from `tileset-curation-panel.tsx` and rebuilding fails the test with `AssertionError [ERR_ASSERTION]: consent from the earlier proposal is not carried into the new review` (25 pass, 1 fail). Restoring the block passes again.
- Issue #4400 closed as completed on 2026-12-09.

## Merge record

Guard merged by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); the missing regression proof was added on 2026-12-09.
