---
id: 123
type: story
title: "Polish Game navigation and tileset previews"
parent: none
covers: []
after: []
tracker_id: "#5229"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5229"
refined: true
hitl: false
risk: low
---

## Acceptance criteria

- Game settings opens the same editor from a flat, keyboard-accessible Game navigation row with the settings icon.
- At default zoom, a tile takes up the same space in small and large sheets and in the Tile overview. Larger sheets scroll instead of shrinking; the Sheet zoom buttons and the enlarged Tile drawing canvas still work.
- Repeat and Source neighbors are available in the Tileset inspector, not below the drawing canvas, in both Sheet and Tile.
- Tile-only editing tools are available on the workspace side rather than taking up space in the inspector.

## Verification

Check the Game navigator at the existing contrast setting and drive the tileset drawer, sheet zoom, and the repeat/neighbor pixel proof in Chromium.

## References

- Capabilities — `docs/editor-features.md`, T-02 and Sheet and Tile.
