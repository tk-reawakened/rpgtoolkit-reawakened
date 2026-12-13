---
title: 'Stabilize browser editor folder-handle fixtures and reads'
type: 'bugfix'
ticket: '23'
created: '2026-12-12'
status: 'done'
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

Verification: `pnpm exec tsc -p tools/browser/tsconfig.tests.json --noEmit` passed. The board-journey file passed 4/4, animation lifecycle passed 1/1, deferred-seed proof passed three repeats, and the connected board journey passed five repeats with two workers after the final test-only change. `pnpm exec tsc -b packages/native-data/tsconfig.json` refreshed stale workspace output needed by the browser server. Perturbations: removing the readiness wait made the deferred-seed proof fail on the early-folder-picker guard; reducing the stored-file busy-read bound from 6 to 1 made the transient-read regression fail.

CI run `49044402202` found one board-journey assertion reading the valid pre-save item snapshot while the asynchronous item save was still in flight. The test now waits for the specific edited item value to reach the project folder before returning to the board. Required CI run `49046301043` passed on head `335f13972889ee601868029b7c867befa6485d50` (all 26 jobs, including `browser (editor-web)` and `gate`). The owner review of `0ba6a77b543ecbef886c1af7ce09b0b24c26a8c6` was clean with no P0-P3; the later `335f13972889ee601868029b7c867befa6485d50` change is test-only and adds no production behavior. PR #5061 merged as `922b77d8d27fa5c29b828b498e5a6aa48d5cec19`; the P3 `test-infra` issue #4968 is closed.
