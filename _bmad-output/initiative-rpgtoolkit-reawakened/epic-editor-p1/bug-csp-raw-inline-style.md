---
id: 37
type: bug
title: "Detect inline styles in raw markup assignments"
parent: epic-editor-p1
covers: [CAP-16]
after: [23]
refined: true
hitl: false
risk: medium
severity: P2
---

# Detect inline styles in raw markup assignments

## Description

The CSP check must allow compliant Preact style props but reject an inline style attribute embedded in raw markup. Raw markup APIs must not bypass the style policy.

## Reproduction

Run the source scan against a production source string that assigns markup with `style="..."` through `outerHTML`. Actual: the scan misses the inline style. Expected: it flags raw markup while continuing to permit Preact style props. Exact-head review of PR #4321 commit `825f157` identified the gap.

## Cause Hypothesis

The scanner likely checks forbidden APIs but does not inspect literal style attributes in strings passed to raw-markup sinks.

## Acceptance Criteria

1. **Raw markup cannot hide inline style**
   **Given** source containing inline-style markup assigned through a raw-markup API
   **When** the source check runs
   **Then** it reports that markup, while compliant Preact style props remain allowed
2. **Tests cover the reported condition**
   **Given** the nested scanner fixtures
   **When** they run
   **Then** they independently detect raw inline style, raw markup sinks, injected style elements and prohibited `setAttribute` routes
3. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it runs against current code
   **Then** raw inline style is already reported and supported Preact props remain permitted, with the evidence recorded in Notes; this supersedes criteria 1 and 2

## References

- parent — Epic 13, `epic-editor-p1`
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4330
- fix and proof — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4321

## Notes

- Risk: medium; this source-scan gap could let a future CSP-policy violation pass review, though it did not change runtime behavior in this PR.
