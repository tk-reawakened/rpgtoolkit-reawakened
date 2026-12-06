---
id: 85
type: bug
title: "Browser editor-artwork paint-layer proof can time out under concurrent runner load"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4783"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4783"
refined: true
hitl: false
risk: low
severity: P3
---

# Browser editor-artwork paint-layer proof can time out under concurrent runner load

## Description

`browser (editor-web)` intermittently fails `browser native pixel New Paint Layer selects a transparent cel and saves manifest-only` at `tools/browser/tests/editor-artwork.spec.ts:4614` with a `toHaveCount(1)` failure on the new layer option. The timeout is Playwright's default 5 seconds, and the same head passes when rerun on a less loaded runner.

## Evidence

- #4775 run 47614160687, job 145970573902: failed, then passed on the rerun.
- #4776 run 47618439566, job 145983975904: failed; final run 47620546494, job 145990537046 passed.
- The test set `page.setDefaultTimeout(10_000)`, but Playwright assertion timeouts are separate; the paint option still had the 5 s default.
- Failures clustered while several full CI runs were executing concurrently; the same head passed once load dropped.

## Cause

The first assertion after clicking **New Paint Layer** used Playwright's default 5 s assertion timeout. A loaded browser could take longer to finish the accepted document edit and render the new `<option>`, so the assertion failed before the option appeared. The 20 s test bound also left little room for a slow acceptance plus the remaining save/decode checks.

## Acceptance Criteria

1. **Bounded wait for the accepted layer**
   **Given** a loaded browser has not yet rendered the new layer
   **When** the test clicks **New Paint Layer**
   **Then** it waits up to 10 s for the option, not the 5 s assertion default.
2. **A missing layer still fails**
   **Given** the editor never adds the paint layer
   **When** the same assertion runs
   **Then** it fails after the bounded timeout rather than passing.
3. **Undo and Redo use the same bound**
   **Given** the accepted layer is removed and restored through history
   **When** the option count changes
   **Then** both checks use the same 10 s bound, and the test's overall bound covers them.
4. **The proof passes under load**
   **Given** several copies of the proof run concurrently
   **When** the browser lane runs
   **Then** the layer option appears without a 5 s timeout failure.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4783
- implementation — `tools/browser/tests/editor-artwork.spec.ts`
- related — #4301 (the New Paint Layer proof), #2322 (permanent fast-test exception)
- failed jobs — run 47614160687 job 145970573902; run 47618439566 job 145983975904

## Notes

- Decision (2026-12-06): pass an explicit 10 s assertion timeout to the paint-option count/value checks and raise the test bound from 20 s to 30 s. The assertion still fails for a genuinely missing layer; it only tolerates a loaded editor.
- Verified locally with the targeted proof and with three concurrent repeats (3/3 passed).
- No product change is claimed.
