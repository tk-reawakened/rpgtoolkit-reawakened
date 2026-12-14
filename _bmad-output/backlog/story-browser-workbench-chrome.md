---
type: story
title: "Browser workbench chrome: menu identity, drawer controls, source arrow"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5108"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5108"
refined: true
hitl: false
risk: low
severity: P3
---

# Browser workbench chrome: menu identity, drawer controls, source arrow

## Description
Polish the browser editor's existing workbench chrome without replacing its connected-editor visual style or changing the desktop layout. The app menu should identify the product as “Reawakened Editor” beside the sword mark and signal that the mark opens a menu; left, right and bottom drawer toggles should be grouped at the top-right while continuing to invoke their registered commands; the Split editor action should have a compact two-pane icon; and the tileset Source select arrow should be inset to match the control's left text padding.

This is a visual/presentation story only. Split-editor availability when no document is open is tracked in #5114, and Return-to-board availability is tracked in #5113. The GitHub story is a native sub-issue of Epic #1357. This record is an independent backlog leaf, not an Epic 11 tickets.toml entry.

## Acceptance Criteria
- The browser menu button presents the sword mark, a compact hamburger cue and “Reawakened Editor” in that order, with a clear accessible menu name.
- The existing left/right/bottom drawer commands, labels and pressed states remain usable from a grouped top-right header control at 320 CSS px and desktop width; their controls are not duplicated in browser panel headers.
- The split command uses a compact side-by-side pane icon; this change does not alter its availability or action behavior.
- The tileset Source select keeps native select semantics and has a visible arrow whose trailing inset matches the select's leading text inset.
- The connected-editor mockup remains the visual style reference; desktop hosts retain their existing control placement.
- Focused unit tests and a real-browser screenshot verify the rendered header and drawer controls at desktop and narrow widths, plus the Source select arrow with a loaded board.

## References
- `docs/design/editor-design-language.md`
- `docs/design/connected-editor/README.md`
- GitHub issues #5113 and #5114 (separate behavioral defects)
