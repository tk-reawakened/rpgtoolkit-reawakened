---
id: 66
type: bug
title: "Browser player audio probes time out waiting for a running AudioContext"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3758"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3758"
refined: false
hitl: false
risk: low
severity: P2
---

# Browser player audio probes time out waiting for a running AudioContext

## Description

Two Chromium player tests in CI timed out while waiting for the host audio probe to observe a running `AudioContext`. The failure is unclassified: it is visible on integrated PR #3754, but available job output does not establish a cause or whether the PR changes caused it.

## Reproduction

1. On integrated PR head `2d5eea1c1047029e5454718aa87d915340a7abf6`, inspect CI run [46573332879](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46573332879), job `browser (player)`, step `xvfb-run -a pnpm browser:test`.
2. The job reports failures in `make-package live player renders named host music with exact trim, tick length, and loop boundaries` (`tools/browser/tests/live-player.spec.ts:1379`) and `Chromium MP3 preserves samples across Xing counts and a one-frame stream at both mixer rates` (`tools/browser/tests/live-player.spec.ts:1573`).
3. Both tests use the real `?package=` player page and `advanceHostAudioSession`; after pressing Shift, `tools/browser/tests/host-audio-probe.ts:128` waits 10 seconds for `window.__hostAudioProbe?.contextState === "running"` and times out.
4. Expected: the probe observes a running context and the tests continue. Actual: both waits time out. The `browser-player-test-results` artifact contains one error-context file per failure; each shows only the `Game screen` page snapshot and test source around the wait. Neither artifact nor the CI log contains a browser console message, worklet-load failure, route error, or observed AudioContext state explaining why the probe did not observe a running context.

## Cause Hypothesis

Unknown. The failure may reflect that the probe did not observe the worklet graph, that the `AudioContext` did not reach `running`, or another test or runner condition. The available output does not distinguish these cases.

## Acceptance Criteria

1. **The probe observes a running context, or exposes why it did not**
   **Given** either affected player test on the exact integrated head
   **When** the test triggers the Shift unlock and waits for audio initialization
   **Then** it either observes `running` and continues, or fails with route, console, and context evidence that identifies the unmet condition.
2. **Tests cover the condition found and fixed**
   **Given** the identified cause
   **When** the focused affected tests run
   **Then** tests prove the cause is detected and the corrected behavior succeeds, including any related path the fix changes.
3. **Or: no change is needed, with proof**
   **Given** the reproduction and recorded probe, route, console, and context evidence
   **When** the failure is analyzed
   **Then** the expected behavior is already correct or the report was mistaken, with evidence recorded in Notes — this supersedes criteria 1 and 2.

## References

- CI run — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46573332879, job `browser (player)`
- CI error artifact — `browser-player-test-results` from run 46573332879; both snapshots show only `Game screen`
- Player tests — `tools/browser/tests/live-player.spec.ts`, the two named specs above
- Probe wait — `tools/browser/tests/host-audio-probe.ts:128`
- Session audio setup — `packages/runner-web/src/live-session.ts`, AudioContext construction and unlock path
- Related integration — PR #3754, head `2d5eea1c1047029e5454718aa87d915340a7abf6`

## Notes

- The failure is unclassified. No change is claimed as its cause or fix.
- The full job reports 101 passing tests and these two timeouts. The captured log contains no browser console or route failure evidence.
