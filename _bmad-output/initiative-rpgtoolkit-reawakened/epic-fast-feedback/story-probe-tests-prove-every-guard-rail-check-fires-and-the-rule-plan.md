---
title: 'Probe tests prove every guard-rail check fires, and the rule-to-check matrix is in docs/guardrails.md'
type: 'feature'
ticket: '9'
created: '2026-12-14'
status: 'in-progress'


baseline_revision: 'a520523b746c000e60893a439f454246060f0262'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['GitHub issue #1893 is the acceptance source; its ticket-store row has no tracker_id.']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** `docs/guardrails.md` promises automated enforcement, but tests do not prove each check still fires. Issue #1893 found editor-ui Node imports caught only by TypeScript, unresolved renderer imports escaping the graph, and part of G4.2 enforced only by review.

**Approach:** Inventory every numbered G1–G7 clause and its real check; add durable violation probes asserting the named check, close the gaps, mechanize decidable G4.2 rules, and document a clause-by-clause check/probe/failure-mode matrix.

## Boundaries & Constraints

**Always:** One matrix row per numbered clause. Each row names a probe or is explicitly review-only with a reason. Probe every automated rule; spot-check two rule removals. Preserve valid controls and report actual fail/warn/defer behavior. Keep runtime behavior unchanged.

**Never:** Weaken rules, fail unrelated unresolved imports, claim untested coverage, or mark mechanically decidable rules review-only. Do not change guardrail policy or copy legacy source.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected behavior | Error handling |
|---|---|---|---|
| Rule probe | A fixture violates one numbered clause | The owning named check fires; valid control passes | Probe fails if enforcement is removed |
| Editor Node import | Static/dynamic `node:fs`, builtin or subpath in editor-ui | ESLint and graph reject; permitted imports pass | Assert rule ID and fixture path |
| Unresolved renderer engine | Known engine import outside render path; permitted render-path control | G4.4 rejects only the outside import | Other unresolved imports remain unaffected |
| G4.2 ownership | Renderer imports game-state types or mutable module state | Enforce what static checks can prove; review remaining semantic ownership | Probe exact rule; explain review-only remainder |
| CI modes | A check warns or classifier defers | Matrix records its actual outcome | Never claim required failure if check only warns/defer |

</frozen-after-approval>

## Code Map

- `docs/guardrails.md`: 31 numbered clauses (G1.1–G1.4, G2.1–G2.5, G3.1–G3.4, G4.1–G4.4, G5.1–G5.4, G6.1–G6.4, G7.1–G7.6); the matrix belongs here and must record the actual check and failure mode for each clause.
- `eslint.config.js`: G2.4 now has static-import and dynamic-import restrictions for Node built-ins and host modules; G4.2 restricts renderer imports of `GameState`/`TickReport` and top-level `let`/`var`; G4.4 has static and dynamic third-party-engine bans. Reuse existing G1/G3 rule fixtures in `packages/core/test/lint-rules.test.ts`; do not change runtime code.
- `tools/deps/graph.mjs` / `tools/deps/test/graph.test.mjs`: r3 now matches known engine specifiers whether dependency-cruiser resolves them or not, while preserving a narrow engine-only matcher; r7 bans Node built-ins from editor-ui/editor-model. Graph tests cover unresolved engine imports, unrelated unresolved imports, renderer-path controls, and editor Node imports. Retain named-rule assertions and controls.
- `tools/guardrails/test/probes.test.mjs` plus `tools/guardrails/probes/`: current WIP covers the new G2.4/G4.2/G4.4 lint rules and positive controls only. Expand this suite to probe every automated guardrail using the owning check, reusing existing fixtures where they already prove the named rule.
- `package.json` (`guardrails:probes:test`) and `.github/workflows/ci.yml` (`checks`): the WIP runner is registered in local scripts and required CI. `.github/pull_request_template.md` already carries the review checklist; preserve it and identify the G4.2 remainder that still requires human review.
- `packages/render-webgl2/src/index.ts`: renderer consumes draw-list/geometry inputs; preserve legitimate immutable draw-list inputs while enforcing state ownership boundaries.


## Tasks & Acceptance

**Execution:**
- [ ] Inventory all 31 clauses and current enforcement/test behavior from source; do not rely on the 2026 audit alone.

- [ ] Add `tools/guardrails/probes/` and `tools/guardrails/test/probes.test.mjs`: deliberate fixtures, named-check assertions, positive controls, and focused runner coverage for each automated check.
- [ ] Close G2 editor-ui Node imports in lint and graph; close G4.4 unresolved known-engine imports without catching unrelated dependencies.
- [ ] Mechanize G4.2's core game-state-type import and mutable module-state boundaries where statically decidable; retain a reasoned review-only remainder.
- [ ] Probe graph and editor checks; register the suite in `package.json` and required CI `checks`.
- [ ] Add one matrix row per numbered clause with check, named probe or review-only reason, and fail/warn/defer outcome.
- [ ] Temporarily remove two rules, prove probes fail, restore rules, and rerun focused probes.

**Acceptance Criteria:** Every automated clause has a deliberate probe that fails when its rule is removed; every other clause has an explained review-only row. New G2/G4 violations fire by name, valid controls pass, and the matrix matches actual CI behavior.

## Implementation Notes

Reuse existing tests where they already assert the named rule; avoid duplicate fixtures. The probe suite must be discoverable and run in CI as issue #1893 requests.

## Plan Change Log


## Review Triage Log


## Design Notes

The audit is only a starting point. Confirm each current check and failure mode. For unresolved bare imports, use a narrow engine-specifier alternative in the existing r3 path matcher, not a blanket `couldNotResolve` rule. Preserve the renderer's public draw-list inputs while enforcing state/ownership boundaries.

## Verification

**Commands:**
- `node --test tools/guardrails/test/probes.test.mjs`
- `node --test tools/deps/test/graph.test.mjs`
- `node --test tools/editor-ui-toolchain/test/tsx-scopes.test.mjs`
- `pnpm graph:check`
- Focused ESLint/type/provenance/licence checks over fixtures used by probes.

**Manual:** Confirm exactly 31 matrix rows, every automated row names its probe, and every review-only row explains why tooling cannot decide it. Confirm two enforcement-removal perturbations fail and restored probes pass.
