---
id: 33
type: bug
title: "Permit CSP-compliant Preact style props"
parent: epic-editor-p1
covers: [CAP-16]
after: [23]
refined: true
hitl: false
risk: low
severity: P2
---

# Permit CSP-compliant Preact style props

## Description

The editor source check rejects compliant Preact style props that the adopted UI contract allows. It should accept the supported CSSOM route while still rejecting raw style injection.

## Reproduction

Run the CSP source check on the editor UI containing a Preact `style={{...}}` prop. Actual: the check reports a forbidden `style=` token. Expected: compliant style props pass; raw style markup and injection APIs remain rejected. CI run 47414451223 reproduced the failure.

## Cause Hypothesis

The scanner likely identifies style syntax from source text without distinguishing Preact props from raw markup assignments.

## Acceptance Criteria

1. **Supported style props pass without weakening CSP checks**
   **Given** source containing a compliant Preact style prop and separate raw style-injection examples
   **When** the source check runs
   **Then** the Preact prop is permitted and the raw markup, `setAttribute` and injected-style routes are rejected
2. **Tests cover the reported condition**
   **Given** the editor source-check tests
   **When** they run
   **Then** a nested fixture proves both the permitted prop and the prohibited routes
3. **Or: no change is needed, with proof**
   **Given** the reported source and check
   **When** the reproduction runs
   **Then** the expected distinction already holds, with the evidence recorded in Notes; this supersedes criteria 1 and 2

## References

- parent — Epic 13, `epic-editor-p1`
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4322
- fix and proof — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4321

## Notes

- Risk: low; the scanner regression blocked CI while the production Preact style route remained within the approved ADR.
