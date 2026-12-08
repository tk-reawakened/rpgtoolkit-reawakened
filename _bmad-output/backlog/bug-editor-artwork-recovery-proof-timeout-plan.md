---
title: 'editor-web region-brush recovery proof exceeds its timeout'
type: 'bugfix'
ticket: '107'
created: '2026-12-06'
status: 'built' # draft | ready-for-dev | in-progress | in-review | built | done | blocked | dropped
baseline_revision: '62c9e72037f50cf65aae0f27dff61b28f69bf182'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick' # none | quick | thorough — set by step-04
review_source: 'pinned' # pinned | auto — set with review by step-04
lenses_ran: ['quick']
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The browser editor's native region-brush proof bundles several cross-layer scenarios into one 30-second test. CI reaches its final recovery assertion after the test deadline even though the captured recovery dialog shows the expected uncertain-write status and no-overwrite refusal.

**Approach:** Move the recovery cases into a separate proof with a minimal project fixture. Keep the existing 30-second limit and preserve both retry outcomes, their per-file statuses, and persisted-byte checks. Do not change production recovery behavior.

</frozen-after-approval>

## Implementation Notes

The original retry assertions now run in a recovery-focused proof with a minimal project fixture; the established 30-second per-test limit remains unchanged. The targeted editor-web command passed both region-brush proofs (14.7 seconds total: 7.5 seconds and 2.4 seconds); no production code changed. Independent quick review returned no findings.

## Verification

**Commands:**
- `TKR_BROWSER_SUITE=editor-web pnpm exec playwright test tools/browser/tests/editor-artwork.spec.ts -g "native region brush"` — expected: the focused proof passes within the existing 30-second per-test limit and reports the retry statuses and persisted-byte assertions.
