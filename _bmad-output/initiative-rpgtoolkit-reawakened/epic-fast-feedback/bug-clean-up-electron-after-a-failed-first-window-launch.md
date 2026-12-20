---
id: 44
tracker_id: "#5176"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5176"
type: bug
title: "Clean up Electron after a failed first-window launch"
parent: epic-fast-feedback
covers: [CAP-13]
after: []
refined: false
hitl: false
risk: low
severity: P3
---

# Clean up Electron after a failed first-window launch

## Description

When the desktop test helper starts Electron but its first-window wait fails, the process can stay alive. The caller cannot clean it up because the helper has not returned its handle. The helper must finish bounded cleanup and surface the original error.

## Reproduction

1. Start a long-running child process and wrap it in an ElectronApplication test double.
2. Provide a launcher that returns the test double after the child starts; make `firstWindow()` reject with a known error.
3. Call the desktop launch helper.
4. Actual: the helper rejects without returning the app, and the child remains alive. Expected: the child exits, temporary user data is removed, and the same error reaches the caller.

## Cause Hypothesis

The helper awaits `firstWindow()` before returning the app. A rejection skips cleanup, so the caller's `finally` block has no app handle to close.

## Acceptance Criteria

1. **The failed launch is cleaned up**
   **Given** the launcher returns an app with a live child whose `firstWindow()` rejects
   **When** the desktop launch helper is called
   **Then** it closes the app within the existing bounds, removes temporary user data, and rethrows the same first-window error
2. **Tests catch a leaked child**
   **Given** the desktop lifecycle test suite
   **When** it runs
   **Then** a regression test fails if the child remains alive, the temporary directory remains, or cleanup replaces the original error
3. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it is run on the current code
   **Then** the child exits, temporary user data is removed, and the caller receives the exact same error object; if the report is mistaken, record that evidence in Notes. This supersedes 1 and 2 and does not close #5098.

## Verify

- `pnpm editor:lifecycle --grep "failed first-window launch"` runs both focused cleanup regressions with the existing one-worker config.
- `pnpm editor:lifecycle --repeat-each=10` passed 180/180 on local macOS arm64 with one worker. Exact-head Windows CI `49370776185` at `239b800783` passed 160 tests with 20 platform-specific skips, one worker; the candidate helper/spec inputs are unchanged. The macOS CI repeat attempt in that run reached 125 passing instances before the original 10-minute step limit, so it is not claimed as a full CI repeat pass. The final required single-pass gate is pending on the current head. No teardown timeout, required-gate relaxation, or timeout increase was introduced.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-fast-feedback/epic-fast-feedback.md
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5176
- parent issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5098
- source — tools/desktop/editor-app.ts, desktop launch and cleanup
- source — tools/desktop/editor-lifecycle.spec.ts, lifecycle proofs
- source — .github/workflows/ci.yml, required desktop document-lifecycle steps

## Notes

- Scope: only failed first-window cleanup is tracked here. #5098 remains open for fresh process/exit sequencing, launch/bridge retry with backoff, and separate activation-race triage if it reproduces.
