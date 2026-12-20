---
title: 'Include extras-rights proof in required content CI'
type: 'bugfix'
ticket: '24'
created: '2026-12-14'
status: 'in-review'
baseline_revision: '10c7c709cc174f4e9d3b1d28041e5324e3668b84'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick', 'blind-hunter', 'edge-case-hunter', 'verification-gap', 'intent-alignment']
review_loop_iteration: 1
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The required Node 24 checks lane omits the extras-rights proof, so rights regressions in the extras pack can pass required CI.

**Approach:** Run the focused `tools/content/test/` suite in the required checks lane, retaining package-level content-pack and new-project tests as separate coverage.

</frozen-after-approval>

## Implementation Notes

This is one CI command change with no product behavior or content-pack scope changes. The full folder was evaluated but is not appropriate while two existing `content-validator.test.mjs` cases fail because the scratch fixture omits `media/basic-demo/SpcMove` (tracked separately as #4863 and classified P3 `test-infra`). Preserve the existing two checks and add only `extras-rights.test.mjs`, as #5149 explicitly requires.

## Verification

**Commands run from the isolated worktree:**
- `pnpm install --frozen-lockfile` — passed.
- `pnpm typecheck` — passed after rebasing onto `10c7c709cc174f4e9d3b1d28041e5324e3668b84`.
- `npx --yes node@24.21.0 --test tools/content/test/generate-outputs.test.mjs tools/content/test/title-author-proof.test.mjs tools/content/test/extras-rights.test.mjs` — 82 passed, 0 failed on the rebased head.
- A local assertion control was perturbed (`CC0-1.0` → `CC0-1.0-perturbed`): the same command returned 81 passed, 1 failed; the original assertion was restored and the command rerun green.
- An independent reviewer also changed the in-memory manifest SPDX to `NOASSERTION`; the expected CC0 assertion failed (81 passed, 1 failed).
- Hosted red/green gate evidence remains pending. The real PR CI will establish the hosted green path; no hosted failing run has been observed.


## Review Triage

- Quick, blind-hunter, edge-case-hunter, verification-gap, and intent-alignment reviewers reported no code findings.
- **P3 evidence gap:** Hosted red/green proof has not been observed. The actual extras-rights SPDX assertion failed under a local in-memory mutation (81 passing, 1 failing); leave hosted behavior as unproven until the real PR CI completes.
