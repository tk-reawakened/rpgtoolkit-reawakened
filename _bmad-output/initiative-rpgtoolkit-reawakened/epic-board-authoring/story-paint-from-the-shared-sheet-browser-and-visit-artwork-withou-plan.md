---
title: "Paint from the shared sheet browser and visit artwork without losing the brush"
type: feature
ticket: 3
status: in-progress
route: full
route_source: auto
risk: medium
context: ["docs/design/board-authoring.md", "docs/design/editor-design-language.md", "docs/design/editor-style-delivery.md", "docs/design/connected-editor/README.md", "docs/editor-features.md", "docs/adr/0022-shared-editor-authoring-contracts.md", "docs/adr/0025-editor-ui-framework-preact-tsx.md", "docs/adr/0031-owned-art-editor-with-permissive-reuse.md", "docs/adr/0038-every-editor-action-is-a-registered-command.md"]
---

<frozen-after-approval reason="Composed board workspace and sheet palette acceptance">

## Intent

Give the real board editor the connected-editor mock's composition: a scene outline and a contiguous tileset sheet beside the canvas, one compact tool row above it, and the contextual inspector on the right. A creator chooses a tile from the sheet, paints, visits that tile's artwork in its own tab and returns to the same board, brush and sheet position. Every feature the board has today stays, but most of it moves out of the permanent button rows.

## Owner amendment, 2026-12-08

The owner asked for the real editor and the connected-editor mock to converge: *"its UI is really polished where the real editor isn't"* and *"less of the yuck everything is buttons styles."* The owner approved making the mock's board **composition** part of 30.3, not a later restyle. The reason: 30.3 already owns the contiguous sheet beside the board. A sheet bolted onto the current layout (five text mode tabs, full-width tool, clipboard, file-action and lighting rows, and a per-tile card list) would not make the board readable. Delivering the sheet inside the composed workspace is the smallest change that gives the owner the result.

This is the **first convergence slice**, not the whole 29/30 redesign. Deeper interaction, definition and settings work stays with 30.4–30.6.

## Dependency reconciliation

`tickets.toml` already records `after = [1, "13.5"]`, and the epic records the 2026-12-06 owner relaxation: 30.3, 30.4 and 30.6 wait for 13.5 tileset curation (#1730), not for all of Epic 13 (13.19, #1743). This plan keeps no 13.19 gate. The 13.5 implementation merged in PR #4473 on 2026-12-08; #1730 stays open only because the project board no longer closes issues automatically. 30.1 (#2974) and the sheet/region-brush provider #2322 (13.23) are both closed. The 2026-12-01 note in the epic that says "30.3 carries 13.19" is kept as marked history and is superseded by the 2026-12-06 note above it.

## Boundaries & Constraints

- The [connected editor mock](../../../docs/design/connected-editor/README.md#boards-and-artwork) is a visual and interaction reference only. Do not copy its markup, CSS, page frame, fixed widths or sample content.
- The workbench's Game/Files navigator stays the left dock. The board shelf is a second column local to the editor. Do not merge project navigation into it.
- Reuse what already exists: one `TilesetBrowser` (add a `sheet` presentation), the `BrowserSession`, `createTileSourcePreviewer`, `openSource`, the board's `BoardSceneOutline`, `BoardLightingView`, `BoardPropertiesView`, `BoardObjectsView` and the `LocalBoardInspector` dock. Add no second browser, previewer, document model, docking library or workspace. Change no board, tileset, scene or engine format.
- Relocate, never remove: every current board command keeps its ID and palette entry. A new user-triggered action is a registered command with a plain-then-technical description (ADR 0038).
- The sheet only selects. Browsing, choosing a source, scrolling, choosing a brush and opening artwork write no file and dirty no document. Only a board paint gesture or command edits the active board.
- Other `TilesetBrowser` consumers (the shell's tileset panel, the tile bitmap editor) keep the list presentation.
- Standalone fallback: a host without an inspector dock (`workspace === undefined`) still gets board properties and the object editor, in a right column.
- Use the existing semantic `--tkr-*` roles. Keep light, dark, high-contrast and forced colours, visible keyboard focus, labels and touch targets. At narrow widths the shelf stacks above the canvas instead of squeezing it. The whole editor never scrolls sideways.
- Out of scope, owned elsewhere: 30.4 linked-definition visits and creation, 30.5 interactions and exits, 30.6 settings, images and atmosphere, Epic 29 item/enemy editors, VS Code ship blockers #2652/#3477, browser storage #4880.

## Composition

| Area | Contents |
| --- | --- |
| Compact top strip (one wrapping row) | A **mode menu** that names the current mode (Tiles ▾; keys 1–5 still switch modes and the menu shows them), tool icons, clipboard icons (Copy, Cut, Paste, Select All), Undo/Redo, zoom, grid, an **Overlays** menu (guides by kind, region filters), layer, Autotile toggle (Tiles mode), the ⚙ Board settings icon, a **More board actions** menu (Import Board as Scene, coordinate upgrades, pre-vector upgrade, Export Board Image) and Show Board Inspector |
| Left board shelf (about 15–17rem) | Scene outline listing only what is placed, with a lock icon per kind; Layers, an open section with an eye per layer and choosable rows; the tileset sheet in Tiles mode; Lights and shading disclosure |
| Centre | The canvas, then the board status bar (board size, layers, current layer, cursor cell, brush, saved/unsaved state). The accessible cell grid, tile field and region actions remain below the canvas as the keyboard and precise-entry route |
| Right | The inspector dock (local or VS Code native), or the standalone column: a header naming the board and its size, then the selection (an object, or Selected tiles while tiles are selected), then the Board settings disclosure of plain sections |

## I/O & Edge-Case Matrix

| Scenario | Given / when | Then |
| --- | --- | --- |
| Composed board | Open a board in the browser editor at 1280×720 | Outline and sheet sit left of the canvas, one compact strip is above it, and the inspector is on the right. No permanent clipboard, file-action or lighting rows remain. |
| Choose from the sheet | Click a tile, or move the sheet cursor with the arrow keys and press Enter or **Select brush** | That tile becomes the retained brush and is marked selected by more than colour. No document becomes dirty and no file is written. |
| Distinct actions | A tile is under the sheet cursor | **Select brush** and **Open artwork** are separate commands; Shift+F10 and right-click offer the same actions. A source with no editor states why Open artwork is unavailable. |
| Artwork visit and return | Paint, open the tile's artwork, return to the board | The board tab, sheet source, scroll position, cursor and brush are unchanged; painting again uses the same brush. |
| Relocated actions | Use Copy/Cut/Paste/Select all, Board settings, Autotile, Import as Scene, the upgrades, Export PNG and Lights and shading | Each works from its new place and is still in the command palette. |
| Narrow pane | 640 px wide, light, dark and forced colours | The shelf stacks above the canvas, every control is reachable by keyboard, nothing scrolls the whole editor sideways. |
| Standalone host | No inspector dock | Board properties and the object editor appear in a right column. |
| VS Code | The real VS Code Web board proof | The same shelf and strip render inside the webview; the native inspector is the only inspector; selection is kept. |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/board-view.tsx` — board composition: top strip, shelf, centre column, standalone column.
- `packages/editor-ui/src/tileset-browser.tsx` — `presentation="sheet"`: contiguous grid, sheet cursor, Select brush / Open artwork commands, Shift+F10 menu.
- `packages/editor-ui/src/icon-action.tsx` — icons for cut, paste, select all, the inspector, settings and the actions menu.
- `packages/editor-model/src/board-view-commands.ts` — icon names on existing commands; no new board behaviour.
- `packages/editor-ui/src/tileset-browser.css`, `board-objects.css` — layout and the sheet using existing roles.
- Tests: `packages/editor-ui/test/` board and browser view tests; `tools/browser/tests/editor-board-*.spec.ts` and a composed-board proof; the VS Code board proofs under `tools/editor-vscode-test/`.

## Tasks & Acceptance

1. Left shelf with outline (open by default), layers, guide filters and lighting; standalone right column.
2. Sheet presentation of `TilesetBrowser` with retained cursor, Select brush and Open artwork commands.
3. Compact strip: segmented modes, icon clipboard actions, Board actions menu, inspector/settings actions.
4. Bounded inspector polish where the existing dock needs it to read as one surface (headings and empty state). Anything larger is a follow-up issue.
5. Real-browser proof: composed layout, choose from the sheet without dirtying, paint, open artwork, return with the same board, brush and scroll, paint again, saved bytes as expected.

Acceptance is the matrix above.

## Implementation Notes

- Tests that relied on the per-tile **More actions** button now open the same menu with Shift+F10 on the tile itself. Tests that clicked the text **Inspector** button now use **Show Board Inspector**, the command's label. Tests that asserted the outline stacking at 740 px now assert it below the new threshold. Tests that clicked a mode button now open the mode menu and choose the item; tests that read its pressed state read the menu button's current mode. Tests that opened Board actions, the Visible layers disclosure or Advanced guide filters now use More board actions, the open Layers section or the Overlays menu, and the action items' command labels. Each change is listed in the PR.

## Plan Change Log

- 2026-12-08: plan created with the owner's composition amendment.
- 2026-12-08, owner review of the second composition: (4) the scene outline lists what is placed, as in the mock; guide switches move to an Overlays menu with the region filters, which become registered commands; Lock edits becomes a lock icon per kind; Layers becomes an outline section with eye toggles. (5) "Board settings" is the one name for the board's properties, opened by a gear icon; the inspector reads header, selection, settings, with quiet sections. (6) Board actions becomes a More board actions command menu; icons are used where they are clear, including Hide Board Inspector. (7) Modes collapse into a menu button that keeps the current mode's name visible; keys 1–5 remain the fast route.
- 2026-12-08, owner review of the first composition: (1) a board status bar at the bottom of the board editor holds the board's facts (size, layer, cell, brush, saved state) and how-to paragraphs move behind "?" help disclosures; a workbench-wide status bar is not part of this story. (2) The permanent Selection actions disclosure goes; **Selected tiles** appears in the inspector only while tiles are selected, through the shared inspector state and the VS Code wire. (3) The cleaner Game/Files navigator style from the mock is a separate follow-up, #4886.

## Review Triage Log

## Verification

- `pnpm typecheck`, `pnpm lint`
- `node --test` on the focused editor-ui tests, each new test under 1 s and perturbation-checked
- `TKR_BROWSER_SUITE=editor-web npx playwright test` on the affected board specs, `--workers=1`
- The VS Code board proof lane
- Before/after screenshots at 1280×720 and 640 px in dark, light and forced colours, compared with the mock, attached to the PR
