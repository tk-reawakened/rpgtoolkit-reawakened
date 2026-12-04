---
id: 35
type: bug
title: "Preserve monotonic artwork revision through Undo"
parent: epic-editor-p1
covers: [CAP-16]
after: [23]
refined: true
hitl: false
risk: low
severity: P2
---

# Preserve monotonic artwork revision through Undo

## Description

Artwork content and serialization should return to their previous values after Undo, but the edit revision is a stale-operation token and must keep increasing.

## Reproduction

Run the artwork-kind conformance case through Apply and Undo. Actual: the test compares `editRevision` as though it were restored data and fails at revision 0 → 2. Expected: restored artwork matches the original while the revision advances across both operations. CI run 47414451223 reproduced the failure.

## Cause Hypothesis

The conformance assertion likely groups the monotonic edit token with the document payload instead of checking it separately.

## Acceptance Criteria

1. **Undo restores artwork without rolling back its edit token**
   **Given** an artwork document at revision 0
   **When** a command is applied and undone
   **Then** artwork content and serialization match the original while editRevision advances monotonically
2. **Tests cover the reported condition**
   **Given** the kind-conformance suite
   **When** it runs
   **Then** it checks exact restored data and a revision increase from the value immediately before Undo
3. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it runs against the current implementation
   **Then** content and revision already satisfy the expected behavior, with the evidence recorded in Notes; this supersedes criteria 1 and 2

## References

- parent — Epic 13, `epic-editor-p1`
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4324
- fix and proof — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4321

## Notes

- Risk: low; the defect was in the conformance expectation and did not change serialized artwork data.
