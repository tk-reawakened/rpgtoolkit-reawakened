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
- [x] `tools/browser/tests/editor-board-journey.spec.ts` -- await fixture-seed readiness, use `readStoredBytes` for persisted bytes, and prove the deferred-seed barrier prevents early folder opens.
- [x] `tools/browser/tests/editor-animation.spec.ts` -- use bounded missing-file retry only for expected persisted/post-save reads; retain one-shot absence checks after Cancel.
- [x] `tools/browser/tests/editor-stored-file-retry.spec.ts` -- confirm the existing transient-read and exhausted-bound regression tests protect bounded retry behavior -- no new test was needed because the existing tests already cover recovery and failure.

**Acceptance Criteria:**
- Given the affected folder-backed browser proofs, when fixture seeding runs under concurrent CI workers, then the editor opens only after all seed writes close and persisted-file reads do not leak a transient `NotReadableError`.
- Given a post-save file read, when the browser briefly reports a missing or stale snapshot, then the bounded helper recovers; a persistent missing file or exhausted busy bound still fails with actionable evidence.
- Given repeated focused editor-web runs at the CI worker count, when the affected proofs execute, then they pass deterministically without skips, broad error suppression, or production-code changes.

</frozen-after-approval>

## Implementation Notes

Owner authorization on 2026-12-12 covers the plan checkpoint and implementation; the user requested the fix, focused evidence, a pushed head for independent review, and merge only after that review and the required gate are green.

The board journey's init script sets `__tkrTestFolder` only after all fixture writes close; `installProject` waits for that signal before opening the folder. The test now defers fixture seeding and verifies that the helper's readiness barrier runs before opening, with an early-picker guard that rejects any premature request. The animation host reader defaults to one missing-file attempt; only expected persisted/post-save reads opt into ten attempts, while the post-Cancel absence check remains one-shot.

Verification on the current working changes: `pnpm exec tsc -p tools/browser/tsconfig.tests.json --noEmit`; focused board-journey file passed (4/4), animation lifecycle passed (1/1), and the deferred-seed test passed three consecutive repetitions (`--repeat-each=3 --workers=1`). Perturbation: removing the readiness wait made the deferred-seed test fail specifically because the early folder-picker guard fired; restoring the wait returned the board suite to green. The earlier transient-read perturbation remains evidence that the stored-file retry test fails when its busy-read bound is reduced from 6 to 1. `pnpm exec tsc -b packages/native-data/tsconfig.json` regenerated the stale workspace output required by the browser server after a focused Playwright launch initially failed on a missing dist export.

The review of `795309c88469fa77d0b7bb27b189ed9adf57c659` requested P2 one-shot cancellation absence and a P3 deferred-seed proof. Both are addressed above; fresh independent review is required on the resulting pushed SHA. Do not merge until that verdict and the required CI gate on the new SHA are green.
