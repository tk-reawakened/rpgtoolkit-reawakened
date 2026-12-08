---
type: bug
title: "Preserve scenery tile slot assignments during rebuilds"
tracker_id: "#4653"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4653"
---

# Preserve scenery tile slot assignments during rebuilds

## Description

Adding scenery tiles before existing tiles changes their persistent numeric output slots. A previously compiled board then renders a different tile at the same slot after the pack is rebuilt. Keep every existing slot-to-tile assignment and allocate new tiles only after the prior highest slot.

## Reproduction

1. Record the outdoor and interior `outputBinding.slots` at the parent #4381 revision.
2. Rebuild the scenery library with the added shoreline, curb, and wood tiles.
3. Compare each existing slot number with its previous tile identity and inspect a compiled board that references a changed slot.

## Acceptance

1. Every pre-existing slot retains its prior tile identity in each regenerated tileset.
2. New tiles use appended slots; no palette insertion or reorder renumbers an existing slot.
3. Previously compiled boards still show the same tile for every existing numeric slot.
4. The output matches the persistent-allocation rules in the native tileset contract.

## References

- Parent story: `story-03-plan.md` (#4381), which remains draft until full scenery-family acceptance.
- Native tileset contract: `docs/spec/formats/native-tileset.md`, §Terrain cutover.
- GitHub issue: [#4653](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4653).