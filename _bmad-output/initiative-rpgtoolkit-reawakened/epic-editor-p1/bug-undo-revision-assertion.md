---
id: 38
type: bug
title: "Assert Undo advances from its immediate artwork revision"
parent: epic-editor-p1
covers: [CAP-16]
after: [23]
refined: true
hitl: false
risk: low
severity: P2
---

# Assert Undo advances from its immediate artwork revision

## Description

The revision test must catch Undo that restores pixels but fails to advance the stale-operation token. Comparing Undo only to the original revision does not prove this.

## Reproduction

Run the artwork conformance case with Apply moving revision 0 → 1 and Undo incorrectly leaving it at 1. Actual: comparison with revision 0 still passes. Expected: Undo's revision must be greater than the value captured immediately before Undo. Exact-head review of PR #4321 commit `825f157` identified the gap.

## Cause Hypothesis

The test likely saved only the initial revision, so the Undo assertion cannot distinguish a valid 1 → 2 advance from a missing advance at 1 → 1.

## Acceptance Criteria

1. **The revision advances across Undo**
   **Given** an artwork command applied at revision 0
   **When** Undo follows the command
   **Then** the restored artwork equals the original and the new revision strictly exceeds the pre-Undo revision
2. **Tests cover the reported condition**
   **Given** the artwork kind-conformance test
   **When** it runs
   **Then** it asserts both original content restoration and a strict increase from the immediate pre-Undo value
3. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it runs against current code
   **Then** Undo already advances from its immediate prior revision, with the evidence recorded in Notes; this supersedes criteria 1 and 2

## References

- parent — Epic 13, `epic-editor-p1`
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4331
- fix and proof — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4321

## Notes

- Risk: low; the monotonic revision behavior existed, but this assertion did not prove Undo preserved it.
