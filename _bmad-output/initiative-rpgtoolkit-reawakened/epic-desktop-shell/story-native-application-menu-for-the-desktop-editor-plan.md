---
title: 'Native application menu for the desktop editor'
type: 'feature'
ticket: 12
created: '2026-12-11'
status: 'in-progress'
baseline_revision: '84973e11c065043f453bcc23d3dff0933c68c4d2'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['{project-root}/docs/adr/0038-every-editor-action-is-a-registered-command.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Desktop creators use the browser-style `☰` menu while Electron can expose unrelated default commands and shortcuts. Close and Quit must not discard unsaved project work without asking.

**Approach:** For #4950 (15.12, CAP-18), show a native menu on macOS, Windows and Linux. Project the shared command registry onto it; keep the palette and use the same editor build in every host.

## Boundaries & Constraints

**Always:** Follow ADR 0038 decisions 2, 5 and 9 and G2/G7. Keep editor actions in the registry, native window actions in the host, IPC sender and payload checks intact, and the 15.3 save/close protections unchanged. Show Settings and Quit in the macOS app menu and normal Window controls without the default Close Window accelerator.

**Never:** Copy command actions into Electron, hard-code a duplicate editor command list, weaken CSP, add OS file-entry behavior owned by 15.4 (#1761), or change the player.

## I/O & Edge-Case Matrix

| Given | When | Then |
|---|---|---|
| Startup or no open project | A creator uses the menu | Open Project and applicable app chrome still work; no stale document commands and no Electron default menu. |
| Different focused editors or a disabled command | Focus or command state changes | The native labels, shortcuts and availability update; clicks from a retired snapshot do not act on a different editor. |
| A field, Monaco, or a document surface owns input | A shortcut is pressed | Exactly one appropriate handler runs; Cut, Copy and Paste in editable text do not touch board data. |
| A document is dirty or a field holds an unsaved draft | Close or Quit is requested by menu or shortcut | The existing check runs; cancelling keeps the draft and current view. Proceeding follows the existing lifecycle. |

</frozen-after-approval>

## Code Map

- `packages/editor-model/src/{commands,page-commands}.ts`: category/order, registry execution, and page definitions; `keys` and shortcut display text have different meanings.
- `packages/editor-ui/src/{command-palette,command-scope,shell}.tsx`: browser menu, focused contributions and keyboard dispatch. Move the command-bar scope anchor off the menu wrapper before omitting it.
- `packages/platform-services/src/services.ts`, `packages/host-web/src/workbench.ts`: pass a native-menu capability into the shared shell. `edit.preferences` already reaches `workbench.openPreferences()`.
- `packages/host-desktop/{app/renderer,src/main,src/ipc,src/preload,src/security}.ts`: follow the active workbench; the renderer owns `beforeunload`, main owns `will-prevent-unload`, and `file.close` runs the shared document close action.

## Tasks & Acceptance

**Execution:**
- [ ] `packages/platform-services/src/`, `packages/host-web/src/workbench.ts`, `packages/editor-ui/src/{shell,command-palette}.tsx`: share the existing category/registry projection with the native sink; publish serializable state only when it changes, with explicit null for absent shortcut data. Omit only `☰` when the service is present.
- [ ] `packages/host-desktop/{app/renderer,src/main,src/ipc,src/preload,src/security}.ts`: install the custom menu before the first window. Validate the named bridge payload and top-frame sender; retire snapshots on project teardown/navigation. Resolve clicks via the current snapshot and registry. Route Settings through `edit.preferences` and Quit through normal guarded app shutdown.
- [ ] `packages/editor-ui/src/{command-palette,command-scope}.tsx`, `packages/host-desktop/`: keep editor-local keys and chords with their existing DOM owners; only assign a native accelerator when there is no competing owner. Keep scope/typing guards and distinguish native text editing from board clipboard operations. Verify existing key aliases, including macOS Command and platform-specific redo.
- [ ] `packages/host-desktop/test/application-menu.test.ts`, `tools/desktop/editor-menu.spec.ts`, `tools/desktop/editor-tracer.config.mjs`: test menu projection, malformed/stale state and the real Electron interactions. Adapt only tests whose desktop `☰` assertion is intentionally replaced by the native menu.

**Acceptance Criteria:**
- Given the same focused editor, when comparing browser `☰` with the desktop File, Edit, Selection, View, Go, Run and Help menus, then both expose the same editor commands; only the desktop hides `☰`.
- Given macOS, when opening the application and Window menus, then expected platform controls work, Settings opens shared preferences, and Reload and the default Close Window shortcut are absent.
- Given the launched editor, when executing a representative command from each nonempty menu and exercising menu and keyboard actions in the matrix, then commands reach the right view exactly once and cancelled exits preserve edits.

## Implementation Notes

- `CommandPalette` projects the registry’s current visible command rows—stable ID, category, label, enabled state, shortcut, and key aliases—to the optional host menu service. The browser retains its own `☰` menu and keyboard handling; the desktop hides only that button when the service exists.
- The desktop host remaps renderer revisions into an ordered per-renderer sequence, validates snapshots and trusted top-frame senders, and routes stale-checked invocations back through the active registry. Full editor-document navigation and window teardown retire the snapshot so a fresh renderer can publish again.
- Electron installs the projected File/Edit/Selection/View/Go/Run/Help menus before opening a window. The File menu keeps the 15.4 project-open action at the host root boundary; edit roles provide native text clipboard actions. macOS app/Window chrome uses native roles; Windows/Linux File menus use the guarded native Quit role. No default Reload or Close Window item is introduced.
- Menu teardown runs on `will-quit`, after Electron has resolved `beforeunload`, so cancelling an unsaved Quit keeps the current menu and workbench usable. Existing 15.3 close/save guards remain in the host lifecycle.
- The menu’s root-level `file.openProject` action is intentionally not reimplemented in this branch; it depends on the root renderer subscriber being delivered by parallel 15.4 work in PR #5048. The menu click is not end-to-end verified until that shared root subscriber is available.

## Plan Change Log

## Review Triage Log

- Rebased the independent review against PR #5049's reviewed head `6daf5252a124ae9c46759a609ffe37c418e97535` (base `84973e11c065043f453bcc23d3dff0933c68c4d2`). Fixed startup Open Project delivery with per-window/document generation checks; bind invocations to the exact published command object; remove native Save/Palette and text-edit accelerators to avoid competing DOM owners; add guarded Ctrl/Cmd+W, menu key hints and modal/inert checks. Focused Electron flow reached and observed cancelled Quit preserving the draft, Preferences opening/closing, and active-tab close, but the Playwright test still times out during `finishEditor` teardown; no green E2E claim. The palette keyboard-toggle path and a Selection/Run action are not yet independently proven. The desktop fixture does not publish a Run setup command, so record that P2 as a follow-up rather than inventing a stub. Latest dependency head `origin/pr/5048` is `d76c11bad1ededcdfcc2a5d7d795218ed236d77f`; branch has not yet been rebased onto it.

## Verification

- Latest targeted run: `pnpm editor:build` — PASS; `pnpm --filter @tk-reawakened/editor-ui typecheck:tests` — PASS; `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` — PASS; `node --test packages/host-desktop/test/application-menu.test.ts packages/editor-ui/test/native-menu-actions.test.ts` — PASS (3 tests).
- `pnpm editor:tracer --grep 'native application menu' --timeout 10000` — FAIL: test reaches the guarded menu flow, but times out in Electron test cleanup (`finishEditor` waits for the app process); the test/worker teardown times out. Do not report this as a product assertion pass. A prior instrumented run observed the unsaved Quit prompt, Preferences visible/closed, and active tab closed before teardown.
- macOS only was available; Windows/Linux menu behavior remains unverified locally. Open Project dispatch still depends on 15.4 root renderer changes in #5048, now fetched at `d76c11bad1ededcdfcc2a5d7d795218ed236d77f`; rebase and verify against that head before merge. Require independent review and `gate` on exact PR head.
