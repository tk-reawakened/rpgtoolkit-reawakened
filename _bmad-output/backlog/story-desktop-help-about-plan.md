---
title: 'Desktop editor: expose Help > About safely'
type: 'feature'
ticket: '117'
created: '2026-12-14'
status: 'built'
baseline_revision: '9a83b1b1f157fafe55d7aafc2417ebae41bac858'
route: 'full'
route_source: 'pinned'
risk: 'medium'
review: 'thorough'
review_source: 'pinned'
lenses_ran: []
review_loop_iteration: 0
context:
  - '{project-root}/AGENTS.md'
  - '{project-root}/docs/guardrails.md'
  - '{project-root}/CONTRIBUTING.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The desktop editor does not register the shared `help.about` command. Its page denies new windows and navigation, so the shared dialog's external links cannot work there.

**Approach:** Register and mount the shared About dialog in the desktop renderer; route the macOS app-menu item through the same command when it is published. Open only the four exact About URLs through a dedicated, main-process-validated IPC call, and display a meaningful packaged version or the development fallback.

## Boundaries & Constraints

**Always:** Keep `setWindowOpenHandler` and navigation guards unchanged. Validate external links at the main-process IPC boundary against exact HTTPS URLs before `shell.openExternal`. Preserve the existing browser host's local licence and notice links.

**Never:** Reuse project-file `openExternal`, allow URL prefixes/origins or arbitrary navigation, or add a generic URL-opening bridge. Do not change project files or the About dialog's unrelated copy.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Open About | Published `help.about` command | Same shared dialog opens from the renderer command and native Help/app menus | No error expected |
| Approved link | Exact HTTPS About URL | Main process opens it through `shell.openExternal` | Return success |
| Unapproved link | Any other value, including URL lookalikes | No external launch | Return `invalid-request` with a URL-specific message |
| Build version absent | Empty or placeholder package version | About reports `Development build` | Dialog still opens |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/about-dialog.tsx` — shared dialog, build label, anchor behavior, and `aboutCommands`.
- `packages/editor-ui/src/about-links.ts` and `src/index.ts` — shared approved destinations exported for the desktop host.
- `packages/host-desktop/app/index.html` — renderer root and strict document policy.
- `packages/host-desktop/app/renderer.ts` — command registry, dialog mounting, and typed host callbacks.
- `packages/host-desktop/src/ipc.ts`, `preload.ts`, `main.ts`, and `about-ipc.ts` — named bridge methods and sender-checked IPC handlers.
- `packages/host-desktop/src/security.ts` — exact URL allowlist and trusted-sender validation; `application-menu.ts` — macOS About dispatch.
- `packages/host-desktop/test/`, `packages/editor-ui/test/about-dialog.test.ts`, and `tools/desktop/editor-security.spec.ts` — unit and live Electron coverage.

## Tasks & Acceptance

**Execution:**
- [x] `packages/editor-ui/src/about-links.ts`, `about-dialog.tsx`, and `index.ts` — centralize exact About URLs, support an optional host link callback, and show a packaged version without changing browser-host behavior.
- [x] `packages/host-desktop/app/index.html` and `app/renderer.ts` — add the mount point; register `aboutCommands(openAbout)`; mount with the exact external links and dedicated callbacks.
- [x] `packages/host-desktop/src/ipc.ts`, `preload.ts`, `main.ts`, `about-ipc.ts`, and `security.ts` — expose named version/open-link calls; validate the exact URL in the main-process handler before opening it; retain sender and navigation guards.
- [x] `packages/host-desktop/src/application-menu.ts` and focused tests — use the published `help.about` command for macOS About, retaining Electron's role only when unavailable.
- [x] Unit tests and `tools/desktop/editor-security.spec.ts` — prove command registration/opening, exact-URL allowlisting, spoofed-sender refusal without a shell call, arbitrary URL refusal, and unchanged window security.

**Acceptance Criteria:**
- Given a desktop workbench, when About is invoked from the command registry or native Help menu, then the shared About dialog is visible.
- Given the macOS app menu and a published About command, when About is clicked, then it dispatches `help.about` rather than Electron's default dialog.
- Given an approved link, when clicked, then only that exact URL can reach the system browser; arbitrary or lookalike URLs are rejected.
- Given an absent/placeholder build version, when About opens, then it says `Development build`.
- Existing window-open and navigation security tests remain green.

## Design Notes

The desktop app currently packages version `0.0.0`, so treat that placeholder (and an empty value) as unavailable. Browser About links remain host-served local copies; desktop uses the exact GitHub `blob/main/LICENSE` and `blob/main/THIRD_PARTY_NOTICES` URLs, plus the existing Codicons and CC BY 4.0 URLs. A shared pure URL module prevents the UI's displayed links and the desktop allowlist drifting apart.

## Implementation Notes

The native menu preserves the published About command across rejected external navigations; actual window-open and navigation guards remain unchanged.

## Plan Change Log


## Review Triage Log


## Verification

**Commands:**
- `pnpm typecheck` — passed after the sender-spoof fix on base `9a83b1b1f157fafe55d7aafc2417ebae41bac858`.
- `pnpm lint` — passed after the sender-spoof fix.
- `pnpm exec node --test packages/host-desktop/test/about-command.test.ts packages/host-desktop/test/security.test.ts packages/host-desktop/test/about-ipc.test.ts packages/host-desktop/test/application-menu.test.ts packages/host-desktop/test/about-menu-item.test.ts packages/editor-ui/test/about-dialog.test.ts` — 19 tests passed, including spoofed-sender refusal and no shell call.
- `pnpm editor:build` — passed after the About IPC handler refactor.
- `pnpm editor:security` — all 8 browser tests passed after the final code edits, including About link dispatch and navigation refusal.

**Mutation evidence:**
- Temporarily broadened `isAllowedAboutLink` to accept every string; the exact-destination test failed on `https://example.com/` (expected `false`, got `true`). Restored the exact allowlist and reran the targeted test; it passed.
- Temporarily removed the `senderWindow === mainWindow` check; the spoofed-sender test failed because `shellCalls` contained the approved license URL instead of `[]`. Restored the identity check and reran the test; it passed.

**Manual checks:**
- Inspected `/tmp/tkr-task4-desktop-about-5116.png`; About dialog shows development build, license/third-party notices, and approved attribution links.
