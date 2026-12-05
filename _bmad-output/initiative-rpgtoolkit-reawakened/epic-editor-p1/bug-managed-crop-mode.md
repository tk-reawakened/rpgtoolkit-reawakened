---
id: 34
type: bug
title: "Select named regions in the managed crop proof"
parent: epic-editor-p1
covers: [CAP-16]
after: [23]
refined: true
hitl: false
risk: low
severity: P2
---

# Select named regions in the managed crop proof

## Description

A managed native crop proof leaves crop controls disabled because the editor opens in Pixels mode. The proof should use the real Named regions mode and retain its saved-result assertions.

## Reproduction

Run the managed crop browser proof through its crop-edit step. Actual: Apply crop stays disabled because Pixels is selected. Expected: the proof switches to Named regions and continues through exact saved geometry, refreshed bounds and runner output. CI run 47414451223 reproduced the failure.

## Cause Hypothesis

The test likely relied on the previous default editor mode rather than choosing the mode that owns crop editing.

## Acceptance Criteria

1. **The crop journey uses the supported mode**
   **Given** the native artwork editor opens in Pixels mode
   **When** the managed crop scenario edits a named crop
   **Then** it selects Named regions and verifies the saved crop, refreshed bounds and runner pixels
2. **Tests cover the reported condition**
   **Given** the real browser crop journey
   **When** it runs
   **Then** the crop-edit path and its exact saved-output assertions pass
3. **Or: no change is needed, with proof**
   **Given** the reported browser journey
   **When** it runs
   **Then** the crop controls are already enabled and its saved-result assertions hold, with the evidence recorded in Notes; this supersedes criteria 1 and 2

## References

- parent — Epic 13, `epic-editor-p1`
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4323
- fix and proof — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4321

## Notes

- Risk: low; the failure was isolated to the browser proof selecting a disabled crop mode.
