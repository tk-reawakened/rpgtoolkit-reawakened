---
id: 39
type: bug
title: "Measure checkpoint validation marginal work"
parent: epic-editor-p1
covers: [CAP-16]
after: [23]
refined: true
hitl: false
risk: low
severity: P2
---

# Measure checkpoint validation marginal work

## Description

The checkpoint work test should allow fixed setup overhead while still detecting work that grows per destination. It must also distinguish capture-phase checks from final-write checks.

## Reproduction

Compare measured validation work for two and four destinations. Actual: the test requires the four-destination count to equal exactly twice the two-destination count, so valid work `2n + 1` fails; capture-phase validation is not independently proved. Exact-head review of PR #4321 commit `825f157` identified both gaps.

## Cause Hypothesis

The test likely treats total work as proportional with zero fixed cost and combines different validation phases into one measurement.

## Acceptance Criteria

1. **Checkpoint work scales with destinations and permits fixed overhead**
   **Given** equal increments in destination count
   **When** validation work is measured
   **Then** marginal work is bounded without requiring exact doubling of totals
2. **Tests cover capture and final-write phases**
   **Given** the checkpoint-group budget tests
   **When** they run
   **Then** capture-phase validation is distinguished from final-write checks while output and cancellation behavior remain covered
3. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it runs against current code
   **Then** valid fixed-overhead work passes and capture-phase validation is independently asserted, with the evidence recorded in Notes; this supersedes criteria 1 and 2

## References

- parent — Epic 13, `epic-editor-p1`
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4332
- fix and proof — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4321

## Notes

- Risk: low; this was a work-measurement test gap, not a changed checkpoint output.
