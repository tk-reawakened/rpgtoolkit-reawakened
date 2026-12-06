---
id: 83
type: bug
title: "Windows desktop SF3 proof can time out on a single 1.5 s Runtime.evaluate"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4779"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4779"
refined: true
hitl: false
risk: low
severity: P2
---

# Windows desktop SF3 proof can time out on a single 1.5 s Runtime.evaluate

## Description

The Windows desktop lane failed the SF3/SF2 packaged-audio step while running the untraced live control. The packed audio evidence had completed; the probe then failed with `Runtime.evaluate did not answer within 1500 ms` for the focus/readiness evaluation.

## Reproduction

- CI run 47614175722, job 145971007183, step `Prove packaged SF3 and SF2 game audio in Electron`.
- `tools/desktop/probe-input.mjs` calls the focus evaluation and the live-status read with one `{ timeoutMs: 1_500 }` request each.
- On a loaded Windows runner the renderer can miss that single bound.

## Cause Hypothesis

A single monolithic CDP request bound has no retry when the host is busy. The owner rule for virtual-device and browser proofs requires bounded retry slices with backoff instead.

## Acceptance Criteria

1. **Timeout-class failures retry**
   **Given** a CDP evaluation that times out at its request bound
   **When** the bounded retry runs
   **Then** it retries with exponential backoff and returns the eventual result.
2. **Real errors still fail fast**
   **Given** an evaluation error that is not a request timeout
   **When** the retry runs
   **Then** it throws the first error without retrying.
3. **The bound is finite**
   **Given** a renderer that never answers
   **When** the retry exhausts its attempts
   **Then** it throws the last timeout after a fixed number of attempts and delays.
4. **The desktop probe uses it**
   **Given** the live focus and status reads in `probe-input.mjs`
   **When** a request times out under load
   **Then** the probe retries instead of failing the whole desktop step.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4779
- failed job — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47614175722/job/145971007183
- implementation — `tools/desktop/probe-input.mjs`, `tools/desktop/evaluate-retry.mjs`
- regression — `tools/desktop/test/evaluate-retry.test.mjs`
- rule — `AGENTS.md` (Prevent test and host overload)
- related — #2005 (fixed initial-status poll window, a different failure)

## Notes

- Decision (2026-12-06): retry only errors whose message matches the CDP request-bound timeout; four attempts with 100/200/400 ms backoff. A renderer error or a closed socket still aborts immediately.
- This is test-tooling robustness, not product behavior.
