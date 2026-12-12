---
title: "Create fonts and animated tiles in the game owning the active tab"
ticket: 212
status: built
---

# Create fonts and animated tiles in the game owning the active tab

Use the owning game's declared layout when creating a new animated tile or bitmap font from the active browser editor tab. Preserve the primary game's layout when no tab is active, and preserve the existing save dialog, path validation, write, and editor-open flow.

## Acceptance

- With a second game's main document active, New Animated Tile and New Font both suggest, validate, and save inside that game's declared reserved folder.
- The resulting editor opens the saved file, and existing single-game creation still works.

## Verification

- `pnpm exec tsc -b`
- `pnpm browser:build`
- `pnpm exec playwright test tools/browser/tests/editor-tile-animation.spec.ts` — 3 passed, including both multi-game creation cases.
