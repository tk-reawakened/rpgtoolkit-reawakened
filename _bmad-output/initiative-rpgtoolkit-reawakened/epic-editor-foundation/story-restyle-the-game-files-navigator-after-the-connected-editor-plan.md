---
type: feature
title: "Restyle the Game/Files navigator after the connected-editor mock"
ticket: 32
status: done
risk: medium
context: ["docs/design/editor-design-language.md", "docs/design/editor-style-delivery.md", "docs/design/connected-editor/README.md"]
---

# Restyle the Game/Files navigator after the connected-editor mock

## Intent

The shared browser workbench's left Game/Files navigator should read like the connected-editor mock's left column: a quiet project tree, not a stack of boxed cards. Keep every current navigation and file action; change only how the same rows and groups are presented.

Owner direction, 2026-12-08, split from 30.3 (#2978) because the navigator is shared by every editor.

## Boundaries & constraints

- Restyle `packages/editor-ui/src/game-view.tsx`, `files-view.tsx` and the shared navigator styles in `tileset-browser.css` using the existing semantic `--tkr-*` roles. No new palette or parallel theme.
- Keep the same tree contents, ordering, routes, commands, roving tab stop, arrow keys, Enter/F2/Delete, context menus, expansion state and rename flow.
- The mock is a visual reference, not shipping markup or CSS. Do not copy its page frame, sample content or fixed widths.
- The Game/Files switch remains the workbench's panel group; make it a compact switch at the top, not a new navigation model.
- Light, dark, high-contrast and forced-colours remain readable; selection is not conveyed by colour alone. The 640 px stacked layout remains usable and no whole-editor horizontal scrolling is introduced.
- No change to `editor-model`, platform-services, formats, documents or commands.

## Target composition

- Plain rows, no box or card around each group; group headings are quiet, with a simple chevron and the existing group label.
- A small type icon at the start of each row; the asset kind in muted right-aligned text.
- One selected row highlight (accent-subtle background plus the existing selection border), not a filled card per row.
- Long names truncate with the full path in the accessible name; deep paths keep their indent.
- Game/Files switch: compact text tabs at the top of the navigator, with the current panel underlined/selected, and the New/refresh/collapse actions kept but visually quiet.
- Empty, reading, failure and rename states keep their live-region/error semantics.

## Code map

- `packages/editor-ui/src/game-view.tsx` — group heading button, row icon/kind, selection.
- `packages/editor-ui/src/files-view.tsx` — row icon/kind, selection, context menu anchor unaffected.
- `packages/editor-ui/src/icon-action.tsx` — reuse `IconGlyph`; add only original line icons needed for asset kinds, if the existing set cannot cover them.
- `packages/editor-ui/src/tileset-browser.css` — `.tkr-game-*`, `.tkr-files-*`, `.tkr-panel-group-switch`, `.tkr-panel-group-header`, narrow and forced-colours rules.
- `packages/editor-ui/test/shell.test.ts` — keep the Game/Files switch assertions; add/update row/group assertions only for intentional moves.
- Browser proofs that open Files/Game: `tools/browser/tests/editor-board-properties.spec.ts`, `editor-artwork.spec.ts`, `editor-web-host.spec.ts`, and the navigator-focused shell test.

## Tasks & acceptance

**Execution:**
- [x] Add a shared navigator type helper (label + original icon) for document kinds and folders, so Game and Files agree.
- [x] Restyle the Game group headings and rows to plain tree rows with type icon and muted right-aligned kind; keep the existing group collapse and keyboard behavior.
- [x] Restyle the Files rows the same way, preserving indentation, the roving tab stop, context menu, rename row and live-region messages.
- [x] Make the Game/Files switch a compact top switch and quiet the panel actions; keep every command.
- [x] Prove the 640 px layout, themes and forced colours; capture before/after screenshots.

**Acceptance Criteria:**
- A project opens in Game and Files with the mock's quiet composition: no boxed group cards, small type icons, muted right-aligned kinds, chevrons and one selected-row highlight.
- Keyboard navigation, focus return, Enter/F2/Delete, context menus, expansion retention, the Game/Files switch and every existing command work with the same accessible names.
- Long names and deep paths remain identifiable; empty, reading, failure and rename states remain truthful.
- No tree content, route, command or file operation changes.

## Verification

- `pnpm typecheck`, `pnpm lint`.
- `node --test packages/editor-ui/test/shell.test.ts` and any new focused navigator test, each under one second.
- The affected browser specs: `editor-board-properties.spec.ts`, `editor-artwork.spec.ts`, `editor-web-host.spec.ts` (or the smallest real-browser proof that opens both Game and Files).
- Before/after screenshots at 1280×720 and 640 px in dark, light and forced colours, recorded in the PR.
- A perturbation proof for any new evidence test: break the row/kind/selection behavior, show the test fails for the claimed reason, restore and pass.

## Results

- `pnpm typecheck`, `pnpm lint`, `pnpm graph:test && pnpm graph`, `pnpm editor-ui-toolchain:check` and `pnpm provenance` pass.
- `node --test packages/editor-ui/test/shell.test.ts`: 24/24 pass; the Game/Files switch, roving focus, open, rename, delete, context menu and accordion cases are unchanged.
- `node --test packages/editor-ui/test/navigator-kind.test.ts`: 1 test, 2 ms; covers document, media, folder and Game-group labels.
- `node --test packages/editor-ui/test/*.test.ts`: 699/699 pass.
- `PLAYWRIGHT_PORT=4175 TKR_BROWSER_SUITE=editor-web npx playwright test tools/browser/tests/editor-board-properties.spec.ts --workers=1`: 1/1 pass in 9.0 s.
- Before/after captures are under `docs/design/captures/editor-style/2026-12-09/`.

## Plan Change Log

- 2026-12-09: created from owner direction #4886; separate from 30.3 because the navigator is shared by every editor.
- 2026-12-09: implemented the restyle, the shared navigator-kind helper and the evidence captures.
- 2026-12-09: merged as 574a85dadad044357690ffd378157eeaf684c3aa (PR #4888); marked done.
