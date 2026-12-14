---
title: 'Close native-menu P2/P3 verification gaps'
type: 'bugfix'
ticket: '14'
created: '2026-12-14'
status: 'in-progress'
baseline_revision: '17af30a8df853aaa40e8212ebeb73d565bb53399'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - _bmad-output/initiative-rpgtoolkit-reawakened/epic-desktop-shell/story-native-application-menu-for-the-desktop-editor-plan.md
  - _bmad-output/initiative-rpgtoolkit-reawakened/epic-desktop-shell/story-desktop-document-lifecycle-and-file-watching-plan.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The native-menu test proves several callbacks but leaves direct behavior gaps: Save invocation count, an active Selection command, Monaco close handling, native accelerator delivery, and the real IPC authorization seam. A stale menu snapshot can also survive a renderer crash, while cleanup errors can hide the assertion that caused a test failure. Linux Close has failed twice with a receipt but no effect; #5073’s correction is now in main and needs a deterministic recheck.

**Approach:** Close these proof gaps using the real Electron editor and deterministic tests. Retire menu commands when the renderer process exits, fail closed without claiming document recovery, preserve primary test failures, and settle the Close reports using the actual #5073 fix plus post-fix evidence.

## Boundaries & Constraints

**Always:** Exercise the application/command path rather than calling a callback to stand in for user input. Preserve the existing command registry, editor lifecycle rules, and Monaco-owned shortcuts. On renderer loss, stale native commands must become unavailable; no document recovery is claimed.

**Never:** Add retries or suppress Close failures; add crash backup/recovery or automatic reload; take ownership of Monaco shortcuts without evidence; absorb the unrelated board-journey mismatch.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Save shortcut | Dirty active document; real platform shortcut | Registered Save runs once and persisted bytes contain the edit | Fail if zero or multiple invocations or readback differs |
| Selection command | Active board and valid Selection context | Enabled menu action runs once and changes the intended selection | Fail if disabled, misrouted, or invoked more than once |
| Renderer exits | Installed native menu followed by `render-process-gone` | Renderer snapshot retires; stale commands cannot be invoked | Keep document recovery explicitly unclaimed |
| Monaco close | Dirty program editor focused; Ctrl/Cmd+W | Existing guarded-close flow appears; cancel retains the edit | Do not override a Monaco-owned shortcut |
| Test cleanup fails | Assertion and Electron teardown both fail | Original assertion remains primary and cleanup failure is visible secondarily | Cleanup failure alone still fails the test |

</frozen-after-approval>

## Code Map

- `tools/desktop/editor-menu.spec.ts` -- existing real-app fixture, persistence readback, menu helpers, `file.close` evidence, and an ordinary-input Ctrl/Cmd+W check; extend with focused, non-callback proofs.
- `tools/desktop/editor-app.ts` -- `finishEditor` teardown can throw from `finally`; preserve primary assertion precedence without masking a teardown-only failure.
- `packages/host-desktop/src/native-menu-install.ts` -- `WindowMenuState`, `trustedTopFrame`, `publishMenu`, navigation retirement, and `detachWindow`; no `render-process-gone` listener currently exists.
- `packages/host-desktop/src/native-menu-ipc.ts` and `native-menu-preload.ts` -- publication/generation/command channels and the renderer bridge that reaches the real sender checks.
- `packages/host-desktop/src/application-menu.ts` -- native accelerators are installed here; use actual keyboard input rather than `MenuItem.click` for accelerator proof.
- `packages/editor-ui/src/command-palette.tsx`, `native-menu-actions.ts`, and `editor-commands.ts` -- published command snapshots, native invocation resolution, and Save registration; reuse these paths, do not add a second registry.
- `packages/editor-model/src/board-view-commands.ts` -- `board.selectAll` and other Selection commands define enablement and execution for a real board context.
- `story-desktop-document-lifecycle-and-file-watching-plan.md` -- excludes backup/crash recovery; do not turn this test task into a recovery feature.

## Tasks & Acceptance

**Execution:**
- [ ] `packages/host-desktop/src/native-menu-install.ts` and focused host/Electron tests -- retire the current generation and clear its snapshot on renderer-process loss, reusing the navigation invalidation boundary.
- [ ] `tools/desktop/editor-menu.spec.ts` -- prove Save-once/readback, one enabled Selection action, guarded close from Monaco, actual accelerator delivery, and direct top-frame publication authorization. Add a deterministic held-publication Close regression for the #5073 race.
- [ ] `tools/desktop/editor-app.ts` and its focused test -- retain the primary assertion if cleanup also fails, while surfacing cleanup-only failure.
- [ ] Reconcile the two historical Linux Close failures with #5077’s merged stale-revision fix and the new regression; do not classify them as test-only or declare product success without passing evidence.

**Acceptance Criteria:**
- Given a dirty saved document, when its platform Save shortcut is pressed, then exactly one registered Save invocation occurs and the serialized file contains the new value.
- Given an active board Selection context, when the Selection command is chosen, then its enabled state is correct and exactly one intended selection change occurs.
- Given a dirty program open in Monaco, when Ctrl/Cmd+W is pressed, then the existing guarded-close prompt is shown and cancelling preserves the program edit.
- Given `render-process-gone`, when native menu state is inspected, then stale renderer commands are retired and no crash-recovery claim or automatic reload occurs.
- Given a real keyboard accelerator or a top-frame renderer publication, when it reaches Electron’s menu/IPC path, then only the authorized action updates the native menu or runs once.
- Given an assertion and cleanup both fail, then the assertion remains the reported primary failure and the cleanup error is retained as secondary evidence.
- Given the forced #5073 publication race during File > Close, when the user action is received, then the active document closes through its existing guard; no retry hides a failure.

## Implementation Notes

- The Save-once criterion is now exercised in the real Electron menu-flow test: the test counts calls to the active Game Settings Save control's `click()` method during the real platform shortcut, asserts exactly one, then retains the serialized-file readback. No production shortcut ownership or native accelerator changed. This closes only the Save-once proof; the broader story remains in progress.
- Verification on base `6782b07c7aff24d24f522b104f4fb372bd6b532b` plus this test change: focused `editor-menu.spec.ts` test and its strict TypeScript check pass. Perturbing the renderer to execute `file.save` twice made the focused E2E fail with `Expected: 1, Received: 2`; after restoring the renderer and rebuilding, the focused E2E passed again.

## Plan Change Log


## Review Triage Log


## Design Notes

The Close symptom was not dismissed: #5077 merged the revision-retention fix on 2026-12-13, and main’s Linux desktop CI lane passed afterward on 2026-12-14. The E2E suite still needs a forced stale-publication Close proof because the existing Save reproduction established that the same receipt-without-effect race was real. The renderer-loss rule is fail-closed menu retirement only; the lifecycle plan explicitly leaves crash recovery and backup out of scope.

## Verification

**Commands:**
- `pnpm editor:build` -- expected: desktop editor build succeeds.
- `pnpm --filter @tk-reawakened/host-desktop run typecheck:tests` -- expected: host desktop source and test types pass.
- `pnpm exec playwright test --config tools/desktop/editor-tracer.config.mjs tools/desktop/editor-menu.spec.ts` -- expected: focused real-Electron menu behavior passes on the local OS; CI verifies Linux behavior.
- `node --test packages/host-desktop/test/application-menu.test.ts` -- expected: native-menu service and IPC contract tests pass.
