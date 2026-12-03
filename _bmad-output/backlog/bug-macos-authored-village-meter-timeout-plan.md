---
title: 'macOS authored-village desktop proof times out waiting for worklet meter'
type: 'bugfix'
ticket: '72'
created: '2026-12-03'
status: 'in-progress'
baseline_revision: '7c28b890e8d4984d8b47b63eaca240d403752774'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** On the same PR head, the macOS desktop proof timed out twice during a 144,000-frame worklet measurement. The AudioContext was running, but its clock advanced only to 2.7813 and 2.5253 seconds by the 9-second deadline.

**Approach:** Treat the timeout as a worklet-progress watchdog, not a fixed total-duration limit. The test-only meter will report bounded frame-progress updates; the existing timeout will restart only when the meter has actually processed more frames. The full capture, PCM energy checks, and hard no-progress timeout remain required.

</frozen-after-approval>

## Implementation Notes

One-shot is appropriate: the diagnosis targets a test-only meter and helper with fewer than 100 changed lines. The failed retry logs show the same requested 3 seconds of render time but only 2.78 and 2.53 seconds of AudioContext progress after 9 seconds. `waitMessage` registers before the meter command, the meter and graph remain strongly referenced through capture, and the meter processes and reports only after the requested frame count. This is evidence of slow-but-ongoing audio rendering exceeding the helper's fixed 3× wall-time deadline, not a missing handler or a completed silent capture. The failure occurs in the real AudioWorklet fallback-bank probe under the CSP proof; it is not the separate authored-village pixel assertion.

Only the test probe changes. Do not modify production audio or the CI gate. Do not accept a partial capture, suppress a timeout, retry as diagnosis, or relax the full-frame/energy assertions. A no-progress capture must still fail within the existing timeout.
The test-only meter emits `measurement-progress` after each 24,000 newly processed frames. Its waiter accepts only strictly increasing progress no greater than the requested frame count, retains the inactivity timeout, and enforces a monotonic absolute deadline at three inactivity windows. It accepts `measured` only for the exact requested frame count. Both ordinary captures and the armed post-rejection capture use this waiter; selected-voice and PCM-energy assertions remain unchanged.

Focused checks pass: meter/probe 9/9, desktop CSP+CDP 12/12, BMad ticket 34/34, and issue-preflight/store 89/89. Full store validation and #4018 stock preflight pass at backlog ID 72; `pnpm audit --prod` reports no known vulnerabilities. On head `02a468e8c5aa0901ded5786cfe98c73bc08c8707`, CI run 47199345037's macOS desktop proof passed. The overall run failed because the merged #4038 ticket reused ID 71 (corrected to 72 in follow-up head `b5ac9241c87c9bff1b00de6208cd295bb3235f87`); unit shard 3's host-conformance assertion also failed, expected “Theirs” but got “Mine” (tracked as #4053; cause and relationship to this PR are unclassified). No production audio code or desktop gate was changed.
The SF2-after-rejection and graph-fallback page evaluations both receive a per-request 150-second CDP limit, covering their nested meter deadlines, explicit waits, and setup headroom; all other evaluations and the CDP handshake remain at 30 seconds. The meter waiter checks its monotonic inactivity and absolute deadlines on every incoming message, so scheduler-delayed timeout callbacks cannot let late progress or completion renew/beat an expired deadline.

## Verification

**Commands:**
- `node --test packages/runner-web/test/worklet-decoder-meter.test.mjs packages/runner-web/test/worklet-decoder-probe.test.mjs` -- expected: slow progressing capture completes with its full measured result; a capture with no meter progress still rejects and cleans up listeners; meter progress does not change its PCM energy result.
- `node --test tools/desktop/probe-csp.test.mjs` -- expected: desktop CSP contract tests pass without weakening the required playback verdict.
- `node --test tools/desktop/test/cdp-client.test.mjs tools/desktop/probe-csp.test.mjs` -- expected: only the two long meter-evaluation routes receive the 150-second request bound; the handshake and ordinary CDP requests retain the default.
