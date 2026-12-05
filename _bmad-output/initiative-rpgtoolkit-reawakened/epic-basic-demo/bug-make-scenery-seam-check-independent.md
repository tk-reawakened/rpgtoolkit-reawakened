---
type: bug
title: "Make scenery seam verification independent and complete"
tracker_id: "#4654"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4654"
---

# Make scenery seam verification independent and complete

## Description

The scenery seam check calls the same painter and supplied-edge selector as the generator. A defect shared by both can pass. The check also omits legal combinations of reduced diagonal neighbourhoods and uses only one fill variant, so its green result does not establish the claimed boundary continuity.

## Reproduction

1. Run the current seam checker and inspect its calls to the generator painter and edge selector.
2. Trace its adjacency enumeration for two legal neighbouring cells whose reduced diagonals differ because a shared diagonal is retained by one center and suppressed by the other.
3. Observe that only one fill tile is compared for each transition.

## Acceptance

1. The checker evaluates actual compiled transition tiles and uses an oracle independent of the production painter and edge-frame selection.
2. The checker includes legal shared-neighbourhood combinations, including diagonal turns and cardinal/diagonal reduction cases.
3. It checks oriented straight edges, turns, and every mixed material-fill variant.
4. A controlled discontinuity in a compiled tile boundary causes the check to fail; the unmodified output passes.

## References

- Parent story: `story-03-plan.md` (#4381), which remains draft until full scenery-family acceptance.
- Native tileset contract: `docs/spec/formats/native-tileset.md`, §Built-in terrain matcher and §Terrain cutover.
- GitHub issue: [#4654](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4654).