---
id: 212
type: bug
title: "Create fonts and animated tiles in the game owning the active tab"
parent: epic-editor-p1
after: [6, 20]
tracker_id: "#4944"
status: in-progress
hitl: false
risk: medium
---

# Create fonts and animated tiles in the game owning the active tab

## Description

With more than one game open in a browser project, **New Animated Tile…** and **New Font…** must suggest and validate their destinations against the game owning the active editor tab, rather than always using the primary game's layout. Keep the primary-game fallback when no document is active.

## Acceptance Criteria

- Creating each asset with a secondary game's main document active defaults to that game's reserved `Tiles` or `Font` folder and saves a valid new document there.
- Existing single-game creation behavior and no-active-document fallback remain unchanged.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4944
- Related providers: [animated tile authoring](story-animated-tile-authoring-plan.md), [bitmap font editor](story-restore-the-legacy-bitmap-font-editor-plan.md).

## Verification

`pnpm exec tsc -b`; `pnpm browser:build`; `pnpm exec playwright test tools/browser/tests/editor-tile-animation.spec.ts`. The focused Chromium spec creates each asset from a second game's active main-document tab and checks the saved header and path.
