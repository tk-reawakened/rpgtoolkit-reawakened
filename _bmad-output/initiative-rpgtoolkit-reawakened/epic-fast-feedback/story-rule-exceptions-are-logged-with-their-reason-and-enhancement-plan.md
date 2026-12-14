---
title: 'Exception ledger records rule breaks and their resolution'
type: 'feature'
ticket: 7
tracker_id: '#1896'
created: '2026-12-14'
status: 'in-progress'
baseline_revision: 'f9817e35195d62a7159bcae190b13d0cf5d39282'
route: 'full'
route_source: 'pinned'
risk: 'high'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - '{project-root}/AGENTS.md'
  - '{project-root}/docs/guardrails.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Rule breaks are scattered across comments and the duration allowlist has no durable owner, reason, or removal path. The current CI duration report also loses test-file attribution, making stable per-test exceptions difficult to record.

**Approach:** Establish `tools/guardrails/exceptions.json` as the shared record for guardrail, test-duration, and other warn-level exceptions; validate its shape and compare it with observed breaks. Extend the existing no-skips duration path rather than creating a second runner, and keep all new findings advisory under the owner's rollout ruling.

## Boundaries & Constraints

**Always:** New ledger, schema, duration, marker, and issue-state findings are warnings only; they never fail a job or change the existing required gates. Preserve the current skip/todo and coverage failures. A measurable exception has a hard recorded budget; enhancement resolutions use an issue labelled `enhancement`; permanent guardrail exceptions retain their ADR. Remove an entry when its break is gone. Read GitHub issue state with the workflow token and only read permission; API failure warns. The existing owner rule in `AGENTS.md` is already present and must not be duplicated.

**Never:** Do not promote warning checks to enforcement, alter the no-skips/coverage policy, add a blanket skip/quarantine, or reformat unrelated workflows. Do not claim that a closed enhancement resolved a still-observed break. Do not treat test fixtures or examples of exception markers as real exceptions.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Valid exception | Well-formed ledger row and matching break | Row is accepted and included in the per-rule summary | No warning |
| Invalid or missing resolution | Missing reason, malformed row, or neither/excess resolution variants | Report the exact ledger field path and continue | Warning only; ignore the invalid row for matching |
| Unlogged or over-budget break | Observed marker/test has no row or exceeds its budget | Name rule, relative file, test/line, and measured value | Warning only; existing hard gates remain unchanged |
| Stale or closed resolution | Marker is absent, test is at/below threshold, or enhancement is closed while break remains | Request removal, or reopening/replacement of ticket as appropriate | Warning only |
| API unavailable | GitHub issue state/labels cannot be read | Preserve repository-local results and state that issue status is unknown | Warning only |

</frozen-after-approval>

## Code Map

- `tools/no-skips/{progress,durations,run}.mjs` -- reporter, duration parser, and existing runner/ledger behavior.
- `tools/no-skips/test/{no-skips,durations}.test.mjs` -- reporter and duration regression coverage.
- `tools/guardrails/exceptions.json`, `check-exceptions.mjs`, and `test/check-exceptions.test.mjs` -- shared ledger, single JSON validation seam, and issue/marker checks.
- `.github/workflows/ci.yml` -- shard wiring, `checks` job, and narrowly scoped permissions.
- `docs/guardrails.md`, `CONTRIBUTING.md`, `.github/pull_request_template.md` -- document the existing owner rule; it is already present in `AGENTS.md`.

## Tasks & Acceptance

**Execution:**
- [ ] `tools/guardrails/exceptions.json` and `tools/guardrails/check-exceptions.mjs` -- add the explicit ledger contract and one field-path validator/checker; seed current real guardrail and duration exceptions, including a reason, bound, and valid enhancement/permanent resolution for each.
- [ ] `tools/no-skips/progress.mjs`, `tools/no-skips/durations.mjs`, `tools/no-skips/run.mjs` -- preserve test file/line/duration from completion events, use stable relative locations, and integrate the ledger without making warning findings or ledger-read/API failures fail the job.
- [ ] `tools/no-skips/test/no-skips.test.mjs`, `tools/no-skips/test/durations.test.mjs`, `tools/guardrails/test/check-exceptions.test.mjs` -- cover event attribution and every matrix condition, including duplicate test names, malformed rows, closed tickets, stale rows, and API failure.
- [ ] `.github/workflows/ci.yml` -- pass the ledger to existing unit shards and add only the narrowly scoped read-only issue permission; keep the new check warning-only and the existing gate graph intact.
- [ ] `docs/guardrails.md`, `CONTRIBUTING.md`, `.github/pull_request_template.md` -- document adding/removing entries, reason and ticket requirements, and the PR's new-exception citation.

**Acceptance Criteria:**
- Given the pinned baseline, when duration reports are generated, then real current breaks have stable file/test locations and reasoned ledger rows; fixtures and prose examples are excluded.
- Given the CI workflow runs, then the new checks and inaccessible issue API remain warning-only, with existing skip/todo, coverage, and required-gate behavior unchanged.
- Given an entry is resolved or its enhancement closes while the break remains, then the report identifies removal or reopening/replacement as appropriate.

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Design Notes

The documented 150-test seed is stale: CI run `49231159860` (2026-12-14, head `86cf31dd87b86e417ec3dd17f4cf544ee6e4002e`) reports 205 over-one-second findings across eight shards, and its TAP duration rows have blank file columns. The existing reporter already receives file/line/name; its completion event exposes `details.duration_ms`. Use that event for stable identity and timing, then seed from this pinned green run and current code. Map each real break to a named enhancement issue or create a focused labelled issue. Real ADR-0013 G6 markers are rows; test fixtures and prose examples are not.

Validate decoded ledger JSON once, return field-path findings, and represent non-measurable budgets as `null`. Preserve the owner's exact mutually exclusive resolution variants. A ledger read failure must warn and fall back to an empty ledger; skip/todo and coverage failures remain unchanged.

## Verification

**Commands:**
- `node --test tools/guardrails/test/check-exceptions.test.mjs` -- expected: validator and issue-state cases pass.
- `node --test tools/no-skips/test/no-skips.test.mjs tools/no-skips/test/durations.test.mjs` -- expected: reporter attribution and duration behavior pass.
- `node tools/no-skips/run.mjs tools/no-skips/test/durations.test.mjs --duration-ledger tools/guardrails/exceptions.json` -- expected: targeted no-skip checks pass and duration findings remain advisory.
- Run the new ledger checker against a mocked GitHub response and the current tree -- expected: complete marker/test reconciliation, actionable warnings only, no live write permissions.

**Manual checks (if no CLI):**
- Inspect CI `permissions` and `needs`: only `issues: read` is added where required, no job is removed or made newly required, and no warning-only step changes its success state.
- Confirm the populated ledger accounts for the observed baseline rather than freezing the stale count of 150, and every created/updated enhancement issue is linked to its matching exception.
