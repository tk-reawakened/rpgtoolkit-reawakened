---
id: 36
type: bug
title: "Assert checkpoint outcomes rather than guard call counts"
parent: epic-editor-p1
covers: [CAP-16]
after: [23]
refined: true
hitl: false
risk: low
severity: P2
---

# Assert checkpoint outcomes rather than guard call counts

## Description

A checkpoint regression test fails when safe final-write revalidation adds guard calls, even though publication remains correct. It should assert the contract's ordered outcomes rather than an incidental call count.

## Reproduction

Run the checkpoint-group proof with final-write revalidation enabled. Actual: the test expects two guard calls and fails when the correct path makes four. Expected: it verifies ordered publication, correct bytes, cancellation and failure behavior without pinning implementation call count. CI run 47414451223 reproduced the failure.

## Cause Hypothesis

The test likely equates one historical validator invocation with the user-visible guarantee, despite asynchronous revalidation being required.

## Acceptance Criteria

1. **Checkpoint assertions match observable behavior**
   **Given** guarded asynchronous checkpoint publication
   **When** destinations are written or publication is cancelled
   **Then** the correct bytes and ordering are required while an internal validator call count may vary
2. **Tests cover the reported condition**
   **Given** the checkpoint-group tests
   **When** they run
   **Then** they distinguish successful final-write protection, cancellation and partial failure
3. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it runs against current code
   **Then** valid revalidation already passes without relying on a call count, with the evidence recorded in Notes; this supersedes criteria 1 and 2

## References

- parent — Epic 13, `epic-editor-p1`
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4325
- fix and proof — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4321

## Notes

- Risk: low; the assertion blocked CI but the final-write guard remained in place.
