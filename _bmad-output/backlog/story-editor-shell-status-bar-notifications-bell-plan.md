---
title: 'Editor shell: add a status-bar notifications bell'
type: 'feature'
ticket: '116'
created: '2026-12-14'
status: 'built'
baseline_revision: '55a940c7c289eaf6d88d029a3dda9f40a86f681d'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - 'docs/guardrails.md'
---

## Intent

**Problem:** Creators cannot notice recent warnings and errors without opening Output, so important feedback can be missed. The session message log and Output panel are now available (#5104 is closed), but the shell has no unread-notification surface.

**Approach:** Add a shared, in-memory notification center derived from the page-session message log, and mount an accessible status-bar bell with a compact native popover in browser and desktop hosts. Keep notification state separate from Output state and expose every action through the registered command system.

## Boundaries & Constraints

**Always:** Count and list only warning/error messages; clear unread state when the popover is opened; keep the full Output log and footer status reporting intact. `Clear` clears only the notification list and unread count; Output's existing `Clear output` command alone clears the log. Preserve prior notifications when Output is cleared, and do not re-import old log entries after clearing notifications or Output. Keep the UI shared between browser and desktop, use registered commands for actions, and provide keyboard access, Escape dismissal, and focus return.

**Never:** Replace or hide Output, route notification Clear through `SessionMessageLog.clear()`, persist notifications beyond the page session, add host-specific notification behavior, or change project files when clearing either surface.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Informational message | Append `info` to the session log | Output/footer behavior is unchanged; notification count/list do not change | No error expected |
| Warning or error | Append a warning/error | Add it once to the notification list and increment unread count | Keep the message visible in Output and footer |
| Open notifications | Bell or `View: Show notifications` | Open recent warning/error popover and reset unread count | Escape closes and returns focus to the invoking control |
| Clear notifications | Non-empty notification list | Empty notification list and reset unread count; Output log remains unchanged | No error expected |
| Clear Output | Existing Output command | Empty Output log; existing notifications remain and old log messages do not reappear | No error expected |
| Open Output unavailable | No active workbench | Keep `Open Output` registered but disabled with a reason | Do not throw or silently target another workbench |
| Workbench changes before focus runs | `Open Output` schedules focus for workbench A, then B becomes active before the frame callback | Ignore A's stale callback; never focus B's Output accidentally | No error expected |

## Code Map

- `packages/editor-model/src/session-message-log.ts` -- page-session source; `append`, `clear`, and subscription are the seam for observing new messages.
- `packages/editor-model/src/index.ts` and `packages/editor-model/test/session-message-log.test.ts` -- public model exports and current log lifecycle tests; add the notification-center export and focused unit tests without changing log ownership.
- `packages/editor-ui/src/output-view.tsx` and `packages/editor-ui/src/shell.tsx` -- existing Output rendering, `view.clearOutput` command, and bottom panel; keep these intact and add a separate status-bar surface.
- `packages/editor-ui/src/mount.ts`, `packages/editor-ui/src/index.ts`, and `packages/editor-ui/src/tileset-browser.css` -- shared UI mount/export and status-bar styles; place bell/popover here rather than in either host's bespoke UI.
- `tools/browser/editor-web/index.html` and `tools/browser/editor-web/main.tsx` -- browser footer mount point and page command/log wiring.
- `packages/host-desktop/app/index.html` and `packages/host-desktop/app/renderer.ts` -- matching desktop footer mount point and page command/log wiring.
- `tools/browser/tests/editor-output.spec.ts`, `tools/browser/tests/editor-history.spec.ts`, and `tools/browser/tests/` -- existing Output/History reachability coverage and browser interaction specs; add notifications coverage without removing existing reachability assertions.
- `docs/adr/0038-every-editor-action-is-a-registered-command.md` -- accepted rule: controls invoke registered commands and the palette remains the discoverability floor.

## Tasks & Acceptance

**Execution:**
- [x] `packages/editor-model/src/session-notification-center.ts` and `packages/editor-model/src/index.ts` -- add a DOM-free notification center that observes only newly appended warning/error messages and maintains independent list, open, and unread state.
- [x] `packages/editor-model/test/session-notification-center.test.ts` -- cover info filtering, unread reset, clear independence from Output, and no resurrection of old messages after either clear path.
- [x] `packages/editor-ui/src/notifications.tsx`, `mount.ts`, `index.ts`, and `tileset-browser.css` -- add the shared keyboard-reachable bell/popover and command-backed actions, using native popover dismissal and correct focus return.
- [x] Browser/desktop footer HTML and bootstrap scripts -- mount the shared surface in both hosts and register `Show notifications`, `Open Output`, and notification-only `Clear` commands with current-workbench availability.
- [x] `tools/browser/tests/editor-notifications.spec.ts` -- prove bell/command open, unread display, Escape/focus return, Clear semantics, Output access, and inspect a saved screenshot; retain existing Output and History assertions.

**Acceptance Criteria:**
- Given info and warning/error messages are appended, when the bell is rendered, then only warnings/errors contribute to its unread count and list.
- Given notifications exist, when opened by bell or registered command, then the popover opens, unread resets, and Escape closes it with focus returned.
- Given notifications and Output entries exist, when either Clear command runs, then it changes only its own surface and cleared notifications never reappear from old log entries.
- Given browser or desktop host is active, when `Open Output` runs, then the existing Output panel is shown without replacing its history or suppressing footer errors.
- Given an `Open Output` focus callback is pending for a workbench that is no longer current, when it runs, then it does not focus another workbench's Output.

## Implementation Notes

The shared notification center observes only new warning/error entries, with notification Clear independent from Output Clear. Browser and desktop use the same status-bar component and command-backed actions. `Open Output` captures the invoking workbench and focuses its Output only if that workbench is still connected and current when the focus frame runs.

## Plan Change Log

- 2026-12-14: Completed the shared browser/desktop notification surface and added workbench ownership to deferred Output focus. Corrected the component path and added stale-focus behavior to the matrix.

## Review Triage Log

- Independent review found no remaining blockers. The exact retained-hidden-A pending-read scenario was not reproduced through the UI; the browser regression instead defers A's focus callback, switches to B through the actual project picker, and verifies the stale callback does not transfer focus. The owner guard also covers the retained-workbench case by inspection.

## Design Notes

Keep the notification center as a projection of newly appended log entries, not a second view that rebuilds itself from the full log. This preserves independent Clear semantics: notification Clear records no Output mutation, and Output Clear cannot erase previously surfaced warnings.

## Verification

**Commands:**
- `pnpm exec tsc -b packages/editor-model packages/editor-ui packages/host-web packages/host-desktop` -- passed.
- `pnpm exec tsc -p tools/browser/tsconfig.tests.json` -- passed.
- `pnpm exec eslint packages/editor-ui/src/notifications.tsx tools/browser/editor-web/main.tsx tools/browser/tests/editor-notifications.spec.ts packages/host-desktop/app/renderer.ts` -- passed.
- `node --test packages/editor-model/test/session-notification-center.test.ts` -- passed (2/2).
- `PLAYWRIGHT_PORT=4185 TKR_BROWSER_SUITE=editor-web pnpm browser:test editor-notifications.spec.ts editor-output.spec.ts editor-history.spec.ts` -- passed (3/3), including the existing Output and History reachability assertions.
- `node --test tools/editor-vscode-test/test/web-shell-cancel.test.ts tools/editor-vscode-test/test/web-shell-race.test.ts` -- passed (5/5) after adding the required `#host-notifications` mount slot to five partial browser-host test fixtures. CI run `49226639395` had failed unit shards 3 and 4 because those fixtures omitted the new host slot; the focused rerun now passes.
- Mutation proof: reversing the severity predicate made both model tests fail (unread count `1 !== 2`, and the cleared-error expectation was missing); making notification Clear call `log.clear()` made the independence test fail (`0 !== 1`); replacing scoped focus with a global Output query made the browser stale-focus assertion fail because B's Output received focus. Restored each mutation; final focused checks above passed.
- Screenshot inspected: `/tmp/tkr-editor-notifications-5115-final.png`.
- The broader `pnpm test:affected` and `pnpm editor:acceptance` were not rerun after the final focus test change; focused model and browser checks cover the changed paths.

**Manual checks:**
- Inspect the browser screenshot at desktop width; confirm the bell is at the status-bar right, the popover is compact, and the main editor/game viewport is not obscured.
- Exercise the same bell and commands in the desktop host; verify Output still contains its session history and footer errors remain visible.
