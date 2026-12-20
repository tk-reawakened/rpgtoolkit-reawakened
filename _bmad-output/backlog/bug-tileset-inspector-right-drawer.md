---
id: 122
type: bug
title: "Put the tileset inspector in the shared right drawer"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5226"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5226"
refined: true
hitl: false
risk: medium
severity: P2
---

# Put the tileset inspector in the shared right drawer

## Description

Open a tileset in the browser workbench. Sheet and Tile place their inspectors inside the tab instead of using the shared right drawer. A narrow canvas makes this especially noticeable. The tileset view appears to own its inspector instead of supplying the workbench with its content.

## Acceptance criteria

1. Given a plain `.tst`, when it opens, then the sheet is visible without a layout file and the workbench drawer shows its current selection, source, tile size and sheet dimensions.
2. Given a chosen tile or region, when the creator changes between Sheet and Tile, then the drawer follows the visible selection and does not replace it with the tileset browser.
3. Given a selection and an unsaved mark, when the creator closes and reopens the drawer, then both remain as they were. The existing layout and tile tools still work in the drawer.
4. Given both a tileset and a board open, when focus changes between them, then the workbench shows the active editor's inspector and never the other editor's controls.

## Boundaries

Follow up on the merged Sheet and Tile layout (#5224). Keep file formats, editing, brush handoff and local inspector behavior in hosts without a shared drawer unchanged.

## Verification

Run the targeted browser proof for opening a plain tileset, selecting, painting, hiding and reopening the drawer, changing views, and switching to a board. Run the existing sheet and tile editing proofs that exercise the moved controls.

## References

- Issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5226
- Spec — docs/editor-features.md#tile-sheet-toggle
