---
title: 'Native application menu for the desktop editor'
type: 'feature'
ticket: 12
created: '2026-12-11'
status: 'in-review'
baseline_revision: '84973e11c065043f453bcc23d3dff0933c68c4d2'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: 'quick'
review_source: 'pinned'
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
- [x] `packages/platform-services/src/`, `packages/host-web/src/workbench.ts`, `packages/editor-ui/src/{shell,command-palette}.tsx`: share the existing category/registry projection with the native sink; publish serializable state only when it changes, with explicit null for absent shortcut data. Omit only `☰` when the service is present.
- [x] `packages/host-desktop/{app/renderer,src/main,src/ipc,src/preload,src/security}.ts`: install the custom menu before the first window. Validate the named bridge payload and top-frame sender; retire snapshots on project teardown/navigation. Resolve clicks via the current snapshot and registry. Route Settings through `edit.preferences` and Quit through normal guarded app shutdown.
- [x] `packages/editor-ui/src/{command-palette,command-scope}.tsx`, `packages/host-desktop/`: keep editor-local keys and chords with their existing DOM owners; only assign a native accelerator when there is no competing owner. Keep scope/typing guards and distinguish native text editing from board clipboard operations. Verify existing key aliases, including macOS Command and platform-specific redo.
- [x] `packages/host-desktop/test/application-menu.test.ts`, `tools/desktop/editor-menu.spec.ts`, `tools/desktop/editor-tracer.config.mjs`: test menu projection, malformed/stale state and the real Electron interactions. Adapt only tests whose desktop `☰` assertion is intentionally replaced by the native menu.

**Acceptance Criteria:**
- Given the same focused editor, when comparing browser `☰` with the desktop File, Edit, Selection, View, Go, Run and Help menus, then both expose the same editor commands; only the desktop hides `☰`.
- Given macOS, when opening the application and Window menus, then expected platform controls work, Settings opens shared preferences, and Reload and the default Close Window shortcut are absent.
- Given the launched editor, when executing a representative command from each nonempty menu and exercising menu and keyboard actions in the matrix, then commands reach the right view exactly once and cancelled exits preserve edits.

## Implementation Notes

- `CommandPalette` projects the registry’s current visible command rows—stable ID, category, label, enabled state, shortcut, and key aliases—to the optional host menu service. The browser retains its own `☰` menu and keyboard handling; the desktop hides only that button when the service exists.
- The desktop host remaps renderer revisions into an ordered per-renderer sequence, validates snapshots and trusted top-frame senders, and routes stale-checked invocations back through the active registry. Full editor-document navigation and window teardown retire the snapshot so a fresh renderer can publish again.
- Electron installs the projected File/Edit/Selection/View/Go/Run/Help menus before opening a window. The File menu keeps the 15.4 project-open action at the host root boundary; edit roles provide native text clipboard actions. macOS app/Window chrome uses native roles; Windows/Linux File menus use the guarded native Quit role. No default Reload or Close Window item is introduced.
- Menu teardown runs on `will-quit`, after Electron has resolved `beforeunload`, so cancelling an unsaved Quit keeps the current menu and workbench usable. Existing 15.3 close/save guards remain in the host lifecycle.
- The root `file.openProject` subscriber from PR #5048 is integrated through merge commit `b89ffebfacc4878215e84dac04712e0d68a3e8db`. The native-menu proof covers opening a project before a workbench snapshot, and blocks a second open while the unsaved-project-switch prompt is active. Issue #1761 remains open for installed-OS file-association proof; this plan does not claim that proof.

## Plan Change Log
- Integrated merged PR #5048 from main at `b89ffebfacc4878215e84dac04712e0d68a3e8db`; preserved its renderer open-notice delivery and project-entry lease ownership while completing the native-menu root action and teardown fixes.

## Review Triage Log

- Rebased the independent review against PR #5049's reviewed head `6daf5252a124ae9c46759a609ffe37c418e97535` (base `84973e11c065043f453bcc23d3dff0933c68c4d2`). Fixed startup Open Project delivery with per-window/document generation checks; bind invocations to the exact published command object; remove native Save/Palette and text-edit accelerators to avoid competing DOM owners; add guarded Ctrl/Cmd+W, menu key hints and modal/inert checks. The expanded menu proof now covers native menu invocation, successive Command Palette shortcut presses toggling open then closed (detecting duplicate dispatch), Save/readback/reload, dirty Close and Quit cancellation, Preferences, active-tab close, and root `file.openProject` opening a second project from the 15.4 subscriber in `ca200ac7fc068dd3bcbe369c3d2133da80a252a4`. Added a native Run-menu proof: focus the Run control to publish that active command context, invoke `runControl.editSetup`, then cancel the form. Selection remains a P2 proof gap because this desktop fixture does not open a board with an active Selection command; do not add a stub merely to populate the category. The Electron process does not exit within normal app/Playwright teardown on this macOS host; `finishEditor` now has bounded quit/close/SIGTERM/SIGKILL cleanup, reports forced termination, and still fails if the process or temp-folder cleanup fails. Record this as P3 `test-infra`; no product assertions are skipped. At that review point PR #5048 remained unmerged; it is integrated from the subsequently merged main revision recorded below.

- Re-review against merged main `b89ffebfacc4878215e84dac04712e0d68a3e8db`: P0 destroyed-WebContents teardown fixed by capturing the WebContents reference/ID at attach and removing listeners without accessing destroyed window state; normal `BrowserWindow.close()` is instrumented for uncaught errors. P1 blank-start File > Open fixed by allowing the root action without a workbench snapshot; the E2E opens the first project before any snapshot exists. P1 candidate ownership fixed so staged/cancelled/retired candidates cannot publish or clear another window’s active menu; `application-menu.test.ts` exercises those ownership transitions. P1 field shortcut fixed in the actual `CommandPalette` key dispatcher; Ctrl/Cmd+W from the dirty title input reaches the existing guarded close flow. P2 Open Project during the dirty-switch prompt is guarded at the root subscriber; the E2E waits for both bridge command deliveries before asserting only one open-dialog invocation. P2 stale menu availability fixed; after the final tab closes the native Close, Revert and Save As items are disabled. The Save shortcut invocation count remains a P2 proof gap (the E2E proves persistence, not invocation count); Selection-action behavior remains a P2 proof gap because this fixture has no active board Selection context. The earlier P3 teardown concern is not reproduced by the final focused run; `finishEditor` exited without signal/force-stop warnings.
- Re-review follow-ups against PR #5049 head `d94e2c64320906218a4ca0111402d2d89347e3f6`: P2 menu refresh now rerenders on focus even when the window was already active; callback closures capture and compare the published document generation, so an old callback cannot invoke into a reloaded renderer. Command publication cleanup no longer retires the active snapshot on every registry change. Root Open Project now rejects modal/in-flight attempts; `openFolder` has an in-flight gate, and its `finally` releases it. `game.openSelected` is enabled only while a multi-game choice is pending. Ctrl/Cmd+W reaches guarded close from ordinary input/textarea targets but leaves Monaco and contenteditable surfaces to their own handlers. E2E assertions now distinguish absent menu items from disabled ones and instrument the native close path for uncaught errors and unintended `before-quit`.
- Re-review against PR #5049 head `5c308ace1d87100d91a7bff70665185e183e97d9`: P1 stale focused-document action fixed by binding desktop document commands to the published project owner and Workbench `viewKey`, refreshing on synchronous focus changes, and no-oping old bindings after project/view changes. `document-command-context.test.ts` executes an old `file.close` through the command registry after switching primary→split but before registering the replacement; the current split Close is the positive control. Removing the view-key guard makes the targeted test fail (1 close, expected 0); restoring it passes. The Electron proof delivers the delayed native Close after pane focus changes, confirms neither pane closes, then uses current File > Close to close only the focused split, with the primary title preserved and the Second editor pane region removed. Reviewer P2 proof gap closed.
- Independent re-review of the corrected split-focus and positive Close proof found no remaining findings in that scope.
- Final independent re-review of exact code head `ae99d3a26591cc742dfc1b3f20a43e5c2f061c9c` found no P0/P1; exact-head CI run #48975176036 passed 26/26 checks. The final Close proof uses `associationGuidance()` as a non-mutating ordering barrier, then records one menu dispatch revision and the matching renderer receipt before asserting the close effect. Remaining P2/P3 items stay on issue #4950 and will be consolidated into one follow-up issue after PR #5049 merges.
- Re-review triage remaining: P2 Save-shortcut invocation count and a live Selection action remain proof gaps (the E2E proves Save persistence and category presence, but not exact shortcut invocation count or a command against an active board); P2 renderer-crash recovery is not part of this change and remains deferred. P3 `test-infra` gaps: OS-level accelerator delivery and the actual sender-auth IPC path are not directly exercised, and `finishEditor`'s cleanup exception can obscure an earlier assertion failure if both fail. Track each remaining item on the single PR issue checklist, with any P2 promoted to one follow-up after the PR merges.
- Latest focused verification on the updated worktree: `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` — PASS; `pnpm --filter @tk-reawakened/editor-ui typecheck:tests` — PASS; focused host-desktop `node --test` group — PASS (15 tests); `node --test packages/editor-ui/test/native-menu-actions.test.ts` — PASS (1 test); `pnpm editor:build` — PASS; `pnpm editor:tracer --grep 'native application menu' --timeout 45000` — PASS (1 test, 3.8s).

- Required CI #48968357596 failed at head `be6e35f5304b08c826cb90ae24d60ccce4653f76` on all three desktop OS jobs: the two dirty-project-switch tests did not reach their Keep editing/Discard changes prompts. Both tests reproduce the same defect locally. `openFolder`'s modal guard saw the closing Command Palette overlay still mounted for the current Preact render and rejected the command. The guard now ignores only the Command Palette for the command it just issued; it still rejects other modal dialogs, and the native-menu callback keeps the strict guard. Verification after the fix: `pnpm editor:build` — PASS; `pnpm editor:tracer --grep 'the shared workbench shows|a candidate removed during the dirty-work confirmation|native application menu' --timeout 45000` — PASS (3 tests).
## Verification
- Final focused verification at code head `ae99d3a26591cc742dfc1b3f20a43e5c2f061c9c`: `pnpm exec tsc --ignoreConfig --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution Bundler --allowImportingTsExtensions --types node tools/desktop/editor-menu.spec.ts` — PASS; `pnpm editor:tracer --timeout 45000` — PASS (7 passed, 1 intentional skip); exact-head CI #48975176036 — PASS (26/26 checks).
- Re-review focused checks after the view-binding fix: `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` — PASS; `node --test packages/host-desktop/test/document-command-context.test.ts` — PASS (2 tests). Perturbing away the owner/view guard made `node --test --test-name-pattern='the command registry can deliver an old Close' packages/host-desktop/test/document-command-context.test.ts` fail (`1 !== 0`); restoring the guard made that exact test pass. `pnpm editor:build` — PASS; `pnpm editor:tracer --grep 'native application menu' --timeout 45000` — PASS (1 test, 4.4s) with pane-specific survival/closure assertions.
- After integrating merged main and the final modal-guard proof change: `pnpm editor:build` — PASS; `pnpm editor:tracer --grep 'native application menu' --timeout 45000` — PASS (1 test, 3.9s). The test proves blank-start File > Open, a dirty-input Ctrl/Cmd+W guard, both bridge command deliveries during the project-switch prompt with exactly one folder-dialog invocation, disabled Close/Revert/Save As after the last tab closes, and normal `BrowserWindow.close()` without uncaught errors. No forced-exit warning was emitted.
- `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` — PASS; `pnpm --filter @tk-reawakened/editor-ui typecheck:tests` — PASS; `node --test packages/host-desktop/test/application-menu.test.ts packages/host-desktop/test/project-entry.test.ts packages/host-desktop/test/activation-arbiter.test.ts packages/host-desktop/test/project-entry-validation.test.ts` — PASS (15 tests). The staged/cancelled menu candidate regression is covered by `application-menu.test.ts`.
- Local native-menu interaction verification ran on macOS; exact-head CI #48975176036 passed 26/26 checks at `ae99d3a26591cc742dfc1b3f20a43e5c2f061c9c`. Independent review found no P0/P1, and PR #5049 is ready for review. Remaining P2/P3 items stay on issue #4950 for one consolidated follow-up issue after merge. Issue #1761 remains open/reopened until installed-OS file-association behavior is proven; no association test or claim is made here.
