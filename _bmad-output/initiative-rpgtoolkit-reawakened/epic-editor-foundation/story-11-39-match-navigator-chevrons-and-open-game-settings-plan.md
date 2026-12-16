---
title: '[11.39] Match navigator chevrons and open Game settings'
type: 'feature'
ticket: 39
created: '2026-12-15'
status: 'ready-for-dev'
baseline_revision: 'f02b021fd93eea49842488fba90219d6c98b9234'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['docs/adr/0038-every-editor-action-is-a-registered-command.md', 'docs/design/connected-editor/README.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Game and Files use heavy triangle markers, and the Game list does not lead back to the editable settings document once it is closed.

**Approach:** Give both navigators the same thin right/down disclosure chevron. Put a visible Game settings command before the Game asset groups and open the active game's existing settings tab through the normal document route. Keep both changes in #5204. The command stays discoverable and explains why it is disabled when no game is available. Preserve selection, keyboard disclosure, theme legibility and narrow layouts, and prove save and reopen in the browser.

</frozen-after-approval>

## Implementation Notes

One-shot: the updates to the existing UI and command seams are small even with focused browser coverage. The medium risk is opening the wrong game's document in a multi-game project; the shell's active owner is the authority.

Use `PROJECT_COMMANDS` in `packages/editor-model/src/project-commands.ts` for `game.openSettings`; bind its target from `activeMain` and use `onOpenPath` in `packages/editor-ui/src/shell.tsx`. Do not synthesize paths, fall back to another game, or change the settings editor or save implementation. Use `CommandButton` and the existing settings icon at the top of `game-view.tsx`. Add one line path to `icon-action.tsx` and reuse its `IconGlyph` for both `game-view.tsx` and `files-view.tsx`; size and rotate from `aria-expanded` in `tileset-browser.css`. Retain the blank file-row icon slot and the existing disclosure handlers.

Extend `tools/browser/tests/editor-workbench-chrome.spec.ts` using `openBoard` and its real project file handles. Given a Game group and a Files folder, toggle by keyboard and verify child visibility, expanded state and matching line icon/orientation; exercise at narrow width and capture browser evidence with light, dark and forced colors. Given the closed settings tab, reopen it from Game, edit and save the title, close it and reopen from the palette; verify the saved title and a single settings tab. Given no active game, the command must be disabled with a reason. In `packages/editor-ui/test/shell.test.ts`, remove the obsolete triangle-stripping expectation from the file-row locator without weakening the existing behavior assertions.

## Plan Change Log

## Review Triage Log

## Verification

**Commands:**
- `TKR_BROWSER_SUITE=editor-web PLAYWRIGHT_PORT=4186 pnpm exec playwright test tools/browser/tests/editor-workbench-chrome.spec.ts --grep 'navigator disclosures and editable Game settings' --workers=1` — proves toggles, route and save/reopen with screenshots.
- `node --experimental-strip-types --test packages/editor-ui/test/shell.test.ts` — existing shell coverage and disabled state.
- `pnpm exec eslint packages/editor-model/src/project-commands.ts packages/editor-ui/src/{shell,game-view,files-view,icon-action}.tsx packages/editor-ui/test/shell.test.ts tools/browser/tests/editor-workbench-chrome.spec.ts` — changed-file lint.
