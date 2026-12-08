---
id: 107
type: bug
title: "editor-web region-brush recovery proof exceeds its timeout"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4812"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4812"
refined: true
hitl: false
risk: low
severity: P2
---

# editor-web region-brush recovery proof exceeds its timeout

## Description

The editor-web CI proof times out while testing recovery after a native region brush write fails. The proof should retain its recovery and no-overwrite checks while completing within its existing per-test time limit.

## Reproduction

1. Run the native region-brush Playwright proof in the editor-web suite on PR #4750 head `62c9e7203`.
2. The proof builds, saves, reopens, stamps, and runs multiple recovery cases in one test with a 30-second limit.
3. CI reaches the final recovery assertion after the limit expires. The captured recovery dialog shows the expected `writing` status and the creation-only refusal, so the artifact does not show a product recovery-state defect.

## Cause Hypothesis

The proof combines several cross-layer scenarios in one 30-second test. Earlier setup and assertions consume the time needed by the later recovery assertions.

## Acceptance Criteria

1. **The recovery proof stays within its existing budget**
   **Given** the editor-web native region-brush recovery scenarios
   **When** the targeted Playwright proof runs
   **Then** it completes without increasing the 30-second test limit or skipping recovery assertions.
2. **Both retry outcomes remain covered**
   **Given** a recovery group with an uncertain existing destination and a group with retryable missing destinations
   **When** the recovery proofs run
   **Then** the refusal and per-file statuses are asserted together, existing bytes are not overwritten, and retryable outputs are verified after writing.
3. **No production recovery change is introduced**
   **Given** the captured CI artifact shows the existing refusal and `writing` outcome
   **When** the proof is split
   **Then** only proof setup and assertions change; recovery behavior and its safety checks remain intact.
4. **Or: no change is needed, with proof**
   **Given** the current proof and its CI artifact
   **When** the targeted run completes within the existing limit and all retry outcomes are asserted
   **Then** record that result in Notes and make no code change.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4812
- pull request — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750
- CI run — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47693422738
- CI failure artifact — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47693422738/artifacts/16006920129

## Notes

- The test lives at `tools/browser/tests/editor-artwork.spec.ts`; the recovery suffix starts after the player-stop assertion.
