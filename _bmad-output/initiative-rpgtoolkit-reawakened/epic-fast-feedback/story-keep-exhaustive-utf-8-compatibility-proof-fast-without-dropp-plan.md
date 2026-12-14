---
title: 'Keep exhaustive UTF-8 compatibility proof fast without dropping scalar cases'
type: 'refactor'
ticket: 37
created: '2026-12-14'
status: 'built'
baseline_revision: '61104bc466dd6c1757512c019d21a6f4476722b2'
route: 'full'
route_source: 'pinned'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: [quick]
review_loop_iteration: 1
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The exhaustive `utf8Encode` compatibility proof exceeds the one-second unit-test rule, but a batch-only comparison misses regressions triggered only when a scalar is encoded as a standalone string (for example, U+1234).

**Approach:** Keep every valid scalar and the independent `TextEncoder` oracle in bounded batches to avoid repeated oracle setup, while also testing each scalar as an individual `utf8Encode` input against the corresponding oracle bytes. Retain explicit boundary checks and remove the temporary duration exception only after the complete proof is under one second.

## Boundaries & Constraints

**Always:** Preserve the complete `0..0x10ffff` range except surrogates in both batched and standalone-input coverage; keep all seven explicit boundaries and the neighboring invalid-surrogate assertions. Keep expected bytes independent of the production encoder.

**Never:** Change production encoding behavior, omit standalone cases, scalars, or boundaries, weaken byte equality, add a skip, or raise the exception budget to make the test appear fixed. Do not change unrelated ledger rows or test timings.

</frozen-after-approval>

## Code Map

- `packages/core/test/canon.test.ts` -- the unique proof title retains seven named boundary cases and currently compares every non-surrogate code point only as a one-scalar string. Keep coverage both for each bounded batch and for each scalar supplied as its own input; the adjacent test verifies representative bytes and rejects five lone-surrogate forms. Reuse the existing `TextEncoder`, `deepEqual`, `equal`, and invalid-input assertions; keep these tests together.
- `packages/core/src/canon/utf8.ts` -- pure production encoder that performs a sizing pass and one output allocation, handles valid surrogate pairs, and throws on unpaired surrogates. This ticket changes no production code.
- `tools/guardrails/exceptions.json` -- current `test-duration` row `packages/core/test/canon.test.ts:358#utf8Encode matches TextEncoder across all scalar values and boundaries`, budget 2,600 ms, resolution `#5142`. The reason cites one successful CI observation of 1,688 ms and says it is not a global-suite claim. Remove only this row once the test itself is remeasured below 1,000 ms.
- `tools/no-skips/run.mjs` and `tools/no-skips/durations.mjs` -- run a selected test file, collect per-test completion durations, and match slow tests to the exception ledger. Use the single-file invocation to verify this change without running the full suite.
- `packages/core/package.json` -- provides the focused core test typecheck script `typecheck:tests`.
- `AGENTS.md`, `docs/guardrails.md` -- require ordinary unit tests under one second and removal of an enhancement-backed exception when its break is resolved.

## Tasks & Acceptance

**Execution:**
- [ ] `packages/core/test/canon.test.ts` -- compare every bounded batch with `TextEncoder` and also compare the standalone `utf8Encode` result for each scalar to its corresponding oracle bytes -- retain explicit boundaries and adjacent invalid-surrogate coverage while reducing per-scalar assertion and oracle-allocation overhead.
- [ ] `tools/guardrails/exceptions.json` -- remove only the #5142 row after the full batched-and-standalone proof measures below one second -- close the exception only when the measured break is gone.

**Acceptance Criteria:**
- Given the scalar proof, when it runs, then every value from `0` through `0x10ffff` other than `0xd800..0xdfff` is checked both in its bounded batch and as a standalone input, with all seven named boundary checks still explicit.
- Given a singleton-specific regression such as an altered encoding only for U+1234, when the proof runs, then it fails even though the batched text remains correct.
- Given malformed surrogate inputs, when the neighboring encoder test runs, then its existing TypeError assertions still pass unchanged.
- Given a fresh targeted duration measurement, when the test completes, then the full proof is under 1,000 ms and its #5142 duration-exception row is removed; no unrelated test or ledger entry changes.

## Implementation Notes

- Replaced per-scalar strings, encoder calls, byte arrays, and assertions with 0x1000-code-point batches. The explicit boundary comparisons and neighboring invalid-surrogate assertions remain unchanged.
- The targeted no-skips run passed all 32 tests; the exhaustive test measured 28.2 ms and the file 455.8 ms on the local Node 26.13.1 run. Removed only the #5142 duration-exception row.
- The fresh worktree needed `pnpm install --frozen-lockfile`; the test-typecheck needed `pnpm exec tsc -b` to produce workspace references before `pnpm --filter @tk-reawakened/core run typecheck:tests` passed.
- Review loopback 1 restored the original standalone-only proof and its #5142 duration exception before re-deriving the expanded acceptance; earlier timing notes refer to the reverted batch-only state.
- Final implementation keeps both 0x1000-code-point batch comparisons and standalone `utf8Encode` calls for every scalar, comparing singleton results to the corresponding `TextEncoder` batch slice.
- Final targeted no-skips run passed 32 tests with 0 skips; the exhaustive proof measured 87 ms and the file 496 ms. The #5142 duration row was removed after measuring below one second; the core test typecheck passed.
- Perturbation proof: temporarily returning one wrong byte only for standalone U+1234 made the exhaustive test fail at its standalone byte-length assertion (1 vs 3); restoring the production encoder returned the targeted run to 32/32 passing.


## Plan Change Log

- 2026-12-14: Following the user's review-loop direction, added standalone-input comparison for every scalar alongside batching. This avoids the known-bad batch-only proof that misses singleton-specific encoder regressions; KEEP the bounded batch oracle, seven explicit boundary checks, and adjacent invalid-surrogate assertions.

## Review Triage Log

- Pass 1: 0 high, 0 medium, 1 low, 0 false, 0 maybe-false. `low / intent_gap` — `canon.test.ts` compared only batched strings, so a standalone-only encoding regression such as the reported U+1234 mutation passed; the owner resolved the omitted invariant by directing restoration of per-scalar standalone coverage.
- Pass 2: 0 high, 0 medium, 0 low, 0 false, 0 maybe-false. Independent Quick review found no remaining issues; it verified 1,112,064 standalone scalars across 272 batches, seven boundaries, five malformed-surrogate assertions, and five negative mutations. The no-skips test passed 32/32 with 0 skips; the proof measured 104.5 ms and the file 771 ms.


## Design Notes

Build batches from numeric code points, not UTF-16 code-unit slices, so a supplementary scalar's surrogate pair stays together. Bound the argument list to `String.fromCodePoint` to avoid engine argument limits. The batch comparison proves normal multi-scalar input, while a standalone comparison for each scalar catches behavior that differs only on single-scalar input; derive the standalone oracle bytes from the corresponding batch-encoded `TextEncoder` result to avoid another oracle allocation per scalar. The seven explicit boundary checks and separate malformed-surrogate test remain.

## Verification

**Commands:**
- `pnpm --filter @tk-reawakened/core run typecheck:tests` -- expected: no TypeScript diagnostics.
- `node tools/no-skips/run.mjs --root . packages/core/test/canon.test.ts` -- expected: targeted file passes with no skips, the exhaustive test measures below 1,000 ms, and no #5142 duration exception is reported.
