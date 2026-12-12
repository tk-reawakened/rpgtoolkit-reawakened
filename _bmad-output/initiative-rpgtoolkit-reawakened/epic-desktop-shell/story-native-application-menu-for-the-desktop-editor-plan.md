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
- The menu’s root-level `file.openProject` action is intentionally not reimplemented in this branch; this branch integrates the root renderer subscriber from PR #5048 head `ca200ac7fc068dd3bcbe369c3d2133da80a252a4`, and the native menu flow verifies opening a second project. PR #5048 is not yet merged, so rebase and re-run the proof against its reviewed head before merge.

## Plan Change Log

## Review Triage Log

- Rebased the independent review against PR #5049's reviewed head `6daf5252a124ae9c46759a609ffe37c418e97535` (base `84973e11c065043f453bcc23d3dff0933c68c4d2`). Fixed startup Open Project delivery with per-window/document generation checks; bind invocations to the exact published command object; remove native Save/Palette and text-edit accelerators to avoid competing DOM owners; add guarded Ctrl/Cmd+W, menu key hints and modal/inert checks. The expanded menu proof now covers native menu invocation, successive Command Palette shortcut presses toggling open then closed (detecting duplicate dispatch), Save/readback/reload, dirty Close and Quit cancellation, Preferences, active-tab close, and root `file.openProject` opening a second project from the 15.4 subscriber in `ca200ac7fc068dd3bcbe369c3d2133da80a252a4`. Added a native Run-menu proof: focus the Run control to publish that active command context, invoke `runControl.editSetup`, then cancel the form. Selection remains a P2 proof gap because this desktop fixture does not open a board with an active Selection command; do not add a stub merely to populate the category. The Electron process does not exit within normal app/Playwright teardown on this macOS host; `finishEditor` now has bounded quit/close/SIGTERM/SIGKILL cleanup, reports forced termination, and still fails if the process or temp-folder cleanup fails. Record this as P3 `test-infra`; no product assertions are skipped. PR #5048 remains unmerged and under independent review; rebase and re-run against its reviewed head before merge.

## Verification

- Focused `pnpm editor:tracer --grep 'native application menu' --timeout 45000` — PASS (1 test, 11.4s); all product assertions completed, including successive Command Palette shortcut presses (open then closed), Preferences close, and opening/cancelling Run setup through the native menu after focusing the Run control. `finishEditor` required SIGKILL after bounded app quit, Playwright close and SIGTERM. It reports this fallback; the test still fails if its product assertions fail or process/temp-folder cleanup cannot complete. Track macOS teardown as P3 `test-infra`, not a product failure. A process sweep found no remaining Electron test processes.
- `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` — PASS; `pnpm --filter @tk-reawakened/editor-ui typecheck:tests` — PASS; `node --test packages/host-desktop/test/application-menu.test.ts` — PASS (3 tests); `node --test packages/editor-ui/test/native-menu-actions.test.ts` — PASS (1 test); `pnpm editor:build` — PASS (`tsc -b` and desktop build).
- macOS only was available; Windows/Linux menu behavior remains unverified locally. PR #5048 at `ca200ac7fc068dd3bcbe369c3d2133da80a252a4` is still unmerged; require independent review, rebase and `gate` on the exact PR head before merge.
