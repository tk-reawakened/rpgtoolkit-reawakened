---
id: 120
type: bug
title: "Character editor workspace diverges from the connected-editor design"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5191"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5191"
refined: true
hitl: false
risk: medium
severity: P2
---

# Character editor workspace diverges from the connected-editor design

## Description

The browser character editor exposes all six authoring sections but its workspace differs substantially from the connected-editor concept. On canary 5d21c32, Appearance presents long lists of animation fields and a small preview, while the right panel remains a tileset browser. Other sections use narrow forms and leave available space unused. The owner provided screenshots of both the editor and all six concept pages.

## Acceptance criteria

1. **Given** a character open in the browser editor, **when** the creator changes sections, **then** a prominent character identity header and clear section navigation remain available. Vertical navigation like Game settings is acceptable; horizontal tabs are not required.
2. **Given** Overview, Moves, Equipment, Progression or Advanced, **when** the creator edits the character, **then** related fields are grouped in a readable layout informed by the concept, with existing supported fields, slots, conditions, previews and linked-resource actions retained.
3. **Given** Appearance, **when** the creator selects a walk, idle, battle or custom stance, **then** the selected stance and useful animation preview are easy to find, with contextual animation assignment and independent collision and activation base editing.
4. **Given** a character or stance is selected, **when** the inspector is visible, **then** it shows relevant character or selection context rather than an unrelated tileset browser.
5. **Given** supported character data, **when** the creator edits, undoes, saves, closes and reopens it, **then** values persist correctly and existing accessibility, validation and supported file-version behavior remain intact.
6. **Given** a real character in the browser host and the interactive design concept, **when** all six sections and their interactions are walked, **then** the resulting implementation differences and intentional departures are recorded in the work's review evidence.

## Boundaries

The mockup is an illustrative guide, not a reason to remove supported controls. VS Code host work is deferred. Movement timing commit behavior is separately tracked in #5019. Do not assume controls not visible in a screenshot are missing.

## Verification

Exercise all six sections in the browser with a real character, including selection, linked resources, accessible editing and edit/undo/save/reopen. Run focused tests for affected components and their callers. Compare with the interactive mockup and the existing Game settings layout.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5191
- design — docs/design/connected-editor/README.md, Character and battle resources
- original appearance story — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2964
- related timing issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5019
