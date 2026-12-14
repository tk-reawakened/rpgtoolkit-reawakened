---
title: 'Type-contract tests no longer spawn full tsc runs'
type: 'chore'
ticket: '28.17'
created: '2026-12-14'
status: 'in-review'
baseline_revision: '9a83b1b1f157fafe55d7aafc2417ebae41bac858'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: []
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Three type-contract tests spawn separate TypeScript compiler processes, adding 2.316–4.552 seconds each when run alone even though the core package already typechecks its test sources.

**Approach:** Move the existing positive and negative type fixtures into the normal core test typecheck, using `@ts-expect-error` to keep negative cases live. Remove the redundant runtime compiler launches without changing production contracts or ordinary runtime behavior.

</frozen-after-approval>

## Implementation Notes

One-shot is appropriate: this is a bounded test-harness refactor with no production-code or API changes. Baseline on Node 24.21.0: the two `contracts.test.ts` cases took 2.440s and 2.316s; the `PlainData` compiler test took 4.552s. The implementation type-imports only these fixtures from a non-runtime `.types.ts` module; `lint-rules.test.ts` retains its unrelated subprocess checks.

- Renamed `contracts.test.ts` to `contracts.types.ts`; it imports the two positive and two negative fixtures into the existing core test typecheck.
- Added descriptive `@ts-expect-error` directives to every invalid contract fixture so weakening a constraint fails the standard typecheck.
- Removed only the `PlainData` compiler subprocess test and its unused `createRequire` import from `lint-rules.test.ts`; unrelated lint subprocess checks remain.
- Deleted the four now-unreferenced fixture `tsconfig.good.json` and `tsconfig.bad.json` files.
- Representative perturbations (removing the `AssertPlainData` bound, removing the `AssertPortData` bound, and making `KeyInput.char` optional) each made the corresponding `@ts-expect-error` directives fail as unused; restoring the contracts returned typecheck to green.
- Final focused verification passed: `pnpm exec tsc -b && pnpm --filter @tk-reawakened/core typecheck:tests`; the retained `lint-rules.test.ts` tests passed in 548ms and 81ms (802ms file total); targeted ESLint passed with ignored fixtures suppressed.

## Plan Change Log

## Review Triage Log

## Verification

**Commands:**
- `npx --yes --package=node@24.21.0 --call 'pnpm exec tsc -b && pnpm --filter @tk-reawakened/core typecheck:tests'` -- expected: success with the positive and negative type fixtures included.
- `npx --yes node@24.21.0 --max-semi-space-size=128 --test --test-reporter=spec packages/core/test/lint-rules.test.ts` -- expected: remaining runtime tests pass without the removed `PlainData` compiler launch.
- `npx --yes --package=node@24.21.0 --call 'pnpm exec eslint --no-warn-ignored packages/core/test/contracts.types.ts packages/core/test/lint-rules.test.ts packages/core/test/fixtures/ports/bad.ts packages/core/test/fixtures/plain-data/bad.ts'` -- expected: no lint errors.
