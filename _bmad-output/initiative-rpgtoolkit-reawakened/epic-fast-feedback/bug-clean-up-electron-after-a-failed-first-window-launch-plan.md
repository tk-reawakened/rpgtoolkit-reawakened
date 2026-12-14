---
title: 'Clean up Electron after a failed first-window launch'
type: 'bugfix'
ticket: '44'
created: '2026-12-14'
status: 'in-progress'
baseline_revision: 'a520523b746c000e60893a439f454246060f0262'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: [quick]
review_loop_iteration: 3
context:
  - '{project-root}/tools/desktop/editor-app.ts'
  - '{project-root}/tools/desktop/editor-lifecycle.spec.ts'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** If the desktop launch helper starts Electron but its first-window wait rejects, it rejects before callers capture the app handle, so their `finally` cleanup cannot close the child or remove its user-data directory. The leaked process can interfere with later lifecycle tests and obscure the original launch error.

**Approach:** Run the existing bounded cleanup against the launched app when first-window acquisition fails, then rethrow the same original error. Add a deterministic lifecycle regression that proves the child exits, user data is removed, and cleanup does not replace the launch error.

</frozen-after-approval>

## Implementation Notes

- `tools/desktop/editor-app.ts` accepts launch and temp-removal overrides for deterministic failure testing; the injected launcher does not resolve/install the Electron binary. If first-window acquisition fails, the helper awaits bounded cleanup and rethrows the original error.
- `tools/desktop/editor-lifecycle.spec.ts` delays child termination so the test can assert cleanup completed before rejection, injects temp-removal failure to prove original-error identity, and uses the bounded cleanup helper in its finalizer.
- The LSP import action was not applied because the configured server indexes the parent checkout rather than this worktree; the required `node:child_process` import was added directly in the assigned worktree.

## Plan Change Log

## Review Triage Log

- Fixed: an explicit shutdown barrier holds cleanup after it starts; a microtask checkpoint proves the launch promise stays pending until release, without a wall-clock sleep.
- Fixed: separate no-override and injected-removal-failure cases assert default directory removal before rejection and verify the injected remover is invoked only after the child exits; the caller still receives the exact `firstWindow()` error object.
- Fixed: the regression's finalizer delegates to `finishEditor`, whose process waits and signal escalation are bounded; the old unbounded `await exited` is removed.
- Fixed: `electronBinary()` is called only by the default Electron launcher, so the injected launcher does not trigger an install or stale-lock wait.
- Deferred as a separate follow-up: other desktop test callers with `finally { finishEditor(...); }` and no captured primary error can still mask an earlier assertion/startup error if their second cleanup also fails. #5098 covers broader process/exit sequencing but does not name this case; the follow-up still needs a dedicated leaf before a broader caller migration.
- Fixed: repeat evidence for the lifecycle regression passed on macOS arm64 (`pnpm editor:lifecycle --repeat-each=10`: 180 tests, one worker, 6.1 minutes) and on exact-head Windows CI `49370776185` at `239b800783` (160 passed, 20 platform skips, one worker).
- Verification: macOS CI run `49370776185` reached 125 passing test instances before the temporary repeated-lane step hit its original 10-minute timeout; no test failure preceded the timeout. The final required workflow is restored to the standard single-pass lifecycle step and original 10-minute bound, so no timeout increase or permanent required-gate expansion remains. The final-head required CI run is pending.

## Verification

**Executed after the final review fixes (Node v26.13.1, pnpm 12.10.1, macOS arm64):**
- `pnpm typecheck` -- PASS.
- `pnpm lint` -- PASS.
- `pnpm editor:lifecycle --grep "failed first-window launch"` -- PASS, 2 tests.
- `pnpm editor:lifecycle` -- PASS, 18 tests.
- `pnpm editor:lifecycle --repeat-each=10` -- PASS, 180 tests, one worker, 6.1 minutes.
- Exact-head CI `49370776185` on `windows-2022`: `pnpm editor:lifecycle --repeat-each=10` -- PASS, 160 passed, 20 skipped, one worker (platform-specific skips).
- Exact-head CI `49370776185` on `macos-15`: the temporary 10× lane reached 125 passing test instances before the original 10-minute step limit; no individual test failure was reported. This does not count as a full Mac repeat pass.
- The final candidate restores the prior one-pass desktop lifecycle gate and 10-minute step cap. Await the final-head required CI checks before merge.
