---
id: 113
type: bug
title: "Completed native brush stamps report cancellation when their anchor resets"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4472"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Completed native brush stamps report cancellation when their anchor resets

## Description

The real browser reports cancellation after a native region brush finishes stamping. Its success callback resets the anchor while the operation's controller remains registered until a later Promise cleanup. The layout effect mistakes that completed operation's own reset for a change cancelling pending work.

## Acceptance Criteria

Verify: A settled stamp retires its controller before publishing success and resetting the anchor. Normal browser render ordering retains the success message and does not abort the completed operation. Changing the floor, selection or target still cancels genuinely pending stamps. The real browser curates, prepares, stamps, saves and reopens the exact expected cells and pixels.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4472
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.

## Verification

Fixed by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- A successful stamp retires its own controller before resetting the anchor: `packages/editor-ui/src/terrain-scene-view.tsx:255-260`. The layout effect only cancels a controller that is still current: `:231-241`.
- Covering test: `packages/editor-ui/test/terrain-scene-native-brush.test.ts:184`. `node --test packages/editor-ui/test/terrain-scene-native-brush.test.ts` -> 12 pass, 0 fail (708.6 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4472 closed as completed the same day. No product code change was required.
