---
id: 72
type: bug
title: "macOS authored-village desktop proof times out waiting for worklet meter"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4018"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4018"
refined: true
hitl: false
risk: medium
severity: P2
---

# macOS authored-village desktop proof times out waiting for worklet meter

## Description

The macOS desktop authored-village proof times out while waiting for the production worklet meter, although the AudioContext is running. The proof must observe valid produced audio and complete, or report evidence that identifies why the meter did not respond.

## Reproduction

1. Inspect PR #3995 head `367c0b132ce30f0470536fd0440eac71604228e9`, CI run [47181772288](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47181772288), macOS desktop job `144523011225`.
2. The packaged SF3/SF2 proof step passes. The later authored-village desktop proof fails with `worklet meter timed out`.
3. Retry the same job at attempt 2, job `144531572173`. It again fails with `worklet meter timed out`: 144000 frames, first window 24000, sample rate 48000 Hz, AudioContext state `running`, `currentTime` 2.5253, timeout 9000 ms.
4. Expected: the meter observes produced audio from the authored-village scenario and the required proof passes. Actual: neither run receives the expected meter response before timeout.

## Cause Hypothesis

Evidence locates the defect in the test observation policy, not the production audio graph or a missing response handler. The 144,000-frame fallback-bank capture used a fixed 9-second deadline derived from three times the requested 3-second render duration. The first exact-head run reached AudioContext `currentTime` 2.7813 seconds at timeout; attempt 2 reached 2.5253 seconds. Both contexts were still `running`. The meter's `process()` decrements remaining frames from actual audio render quanta and posts `measured` only after the requested capture completes; the helper registers its message listener before sending the request. The worklet can therefore be progressing while the fixed wall-clock observation deadline expires. The repeated logs show slow progress, not a completed silent measurement or a no-response handler failure.

## Acceptance Criteria

1. **The authored-village proof measures valid production audio**
   **Given** the authored-village desktop scenario on macOS
   **When** it produces audio through the desktop player's real audio graph
   **Then** the meter receives and reports the expected audio, and the proof completes without weakening or bypassing the audio assertion.
2. **A missing meter response is distinguishable from valid silence or a stalled observer**
   **Given** the meter's handler, processor scheduling, graph, and observation lifecycle
   **When** the relevant failure condition is reproduced in a focused test
   **Then** the test fails if the diagnosed failure returns, passes with the correction, and verifies that valid sound remains measurable.
3. **No cause is guessed from the retry**
   **Given** the two failed exact-head jobs and the focused evidence
   **When** the diagnosis is recorded
   **Then** it identifies whether the defect is in production behavior, observation, or CI infrastructure and cites the evidence; if no code change is needed, it proves why the expected behavior already holds.

## References

- Existing issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4018
- Failed and repeated CI job — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47181772288, macOS desktop jobs `144523011225` and `144531572173`
- Related PR — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3995

## Notes

- The current worktree was based on fresh `origin/main`; backlog ID 71 was free there. No GitHub issue was created.
- Do not merely increase the timeout, retry as diagnosis, suppress the error, or relax the audio assertion.

- Corrected the observer to use the same 9-second limit as an inactivity watchdog: it is restarted only by strictly increasing worklet frame-progress reports. A capture without progress still times out; the terminal response and full-frame PCM-energy checks remain unchanged. Scoped tests simulate slow progress beyond the original deadline and separately prove the no-progress timeout and nonzero meter energy.
