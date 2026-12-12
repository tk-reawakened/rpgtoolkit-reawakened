---
title: 'Stabilize browser editor folder-handle fixtures and reads'
type: 'bugfix'
ticket: '23'
created: '2026-12-12'
status: 'in-review'
baseline_revision: '56f46aa7dbd7921922c2aa8010c0e0a942d7aec89'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="owner's direct request to diagnose and fix #4968, then merge after review and green gate; plan checkpoint approval is delegated to this implementation">

## Intent

**Problem:** CI's editor-web lane intermittently fails different browser proofs while reading project files through folder handles. The reported #4968 attempt had 175/176 tests pass and `NotReadableError` from the board journey's immediate file read; an earlier run reported a newly created animation file missing.

**Approach:** Synchronize the async OPFS fixture seed before opening the project, use the existing bounded stored-file reader for persisted bytes, and ensure the animation proof retries expected post-save visibility rather than treating one missing snapshot as final.

## Tasks & Acceptance

**Execution:**
- [x] `tools/browser/tests/editor-board-journey.spec.ts` -- await fixture-seed readiness and use `readStoredBytes` for reads -- avoid interacting with or reading a folder while its fixture writes are still settling.
- [x] `tools/browser/tests/editor-animation.spec.ts` -- apply bounded missing-file retry to post-save reads -- preserve immediate negative assertions only where absence is the behavior under test.
- [x] `tools/browser/tests/editor-stored-file-retry.spec.ts` -- confirm the existing transient-read and exhausted-bound regression tests protect bounded retry behavior -- no new test was needed because the existing tests already cover recovery and failure.

**Acceptance Criteria:**
- Given the affected folder-backed browser proofs, when fixture seeding runs under concurrent CI workers, then the editor opens only after all seed writes close and persisted-file reads do not leak a transient `NotReadableError`.
- Given a post-save file read, when the browser briefly reports a missing or stale snapshot, then the bounded helper recovers; a persistent missing file or exhausted busy bound still fails with actionable evidence.
- Given repeated focused editor-web runs at the CI worker count, when the affected proofs execute, then they pass deterministically without skips, broad error suppression, or production-code changes.

</frozen-after-approval>

## Implementation Notes

Owner authorization on 2026-12-12 covers the plan checkpoint and implementation; the user requested the fix, focused evidence, a pushed head for independent review, and merge only after that review and the required gate are green.

The board journey's init script sets `__tkrTestFolder` only after all fixture writes close; the test now waits for that signal before opening the folder. Its persisted-file reader uses the existing `readStoredBytes` bounded retry helper and reports the path if the file remains absent. The animation test already waited for its seed-complete signal but limited all file reads to one missing attempt; it now uses ten bounded attempts, retaining `null` for confirmed absence after the bound.

Verification run: `pnpm exec tsc -p tools/browser/tsconfig.tests.json --noEmit`; stored-file retry tests passed (7/7); board-journey and animation proofs passed (12/12) with `--repeat-each=3 --workers=2`. Perturbation: temporarily reduce the default busy-read bound from 6 to 1; the stale-snapshot regression failed with `could not be read after 1 attempts`, then passed after restoring 6. The existing focused test is therefore revert-sensitive for the transient-read behavior.

No separate review subagent was available. Review remains pending on the exact pushed SHA so the owner can perform the requested independent read-only review; do not merge until that verdict and the required CI gate are green.
