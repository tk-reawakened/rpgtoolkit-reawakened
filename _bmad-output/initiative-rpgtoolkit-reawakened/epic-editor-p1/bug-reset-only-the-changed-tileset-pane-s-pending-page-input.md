---
id: 170
type: bug
title: "Reset only the changed tileset pane’s pending page input"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4530"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Reset only the changed tileset pane’s pending page input

## Description

Choosing a different tileset whose model page start is also 1 retains the old set’s unsubmitted page number, so Show page sends an invalid number.

## Acceptance Criteria

- Type an unsubmitted large page, switch that pane to a smaller set, and prove its input resets while the other pane’s pending input remains intact.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4530
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-ui/src/tileset-curation-panel.tsx:193–199`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/editor-ui/test/tileset-curation-panel.test.ts:441` ("choosing a smaller tileset resets only that pane's pending page input") asserts the left pane resets to 1 while the right keeps 33, then verifies both Show page requests.
- `node --test packages/editor-ui/test/tileset-curation-panel.test.ts`: 29 pass, 0 fail (1296 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4530 closed as completed the same day. No product code change was required.
