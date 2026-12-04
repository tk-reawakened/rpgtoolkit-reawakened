---
title: "Restore the production audit with patched DOMPurify"
type: bugfix
ticket: 74
tracker_id: "#4110"
created: 2026-12-03
status: done
baseline_revision: 4e1587c450845eb7852720c2040c48ccb4d5af73
route: oneshot
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The production audit rejects Monaco's DOMPurify 3.4.18 resolution under GHSA-hrxw-jjj6-2g2j, blocking otherwise reviewed PRs.

**Approach:** Move the existing narrow override to the published patched release 3.5.0, regenerate its lockfile resolution and update the existing notice. Preserve Apache-2.0 selection, application code, Monaco and other dependency versions, and every audit/merge gate. Deliver this independently of #2322.

</frozen-after-approval>

## Implementation Notes

Oneshot: the implementation is a small dependency pin, generated lockfile and notice update. The existing CI failure supplies the failing baseline; do not rerun it just to confirm. The advisory and npm metadata independently identify 3.5.0 and retain the dual licence with the Apache-2.0 option. No mutable-version test or sanitizer reimplementation is needed.

The production-bundle check exposed a separate pre-existing mismatch: Monaco imports its vendored DOMPurify 3.4.15 rather than its declared dependency. Issue #4165 records the exact import and bundle evidence and the required runtime repair. This PR restores the declared-dependency audit only; the notice names both copies and no claim is made that it patches the bundled runtime sanitizer.

## Plan Change Log

## Review Triage Log

Ticket validation clarified the named editor/licence checks and required complete, exact-revision evidence for the no-change alternative. No application scope was added. The local bundle check uses the existing production `editorBundles()` entry for `editor-web.js`, rather than rebuilding unrelated player bundles.

Pass 1 (`Audit4110CodeReview`, `openai-codex/gpt-6.2-sol:high`): one high finding, routed to patch. G6 requires applicable licence text in the bundled notice; an external link alone was insufficient. Issue #4172 tracks it. The notice now includes the installed release's verbatim Apache-2.0 text, which the reviewer also verified matches the vendored release. The reviewer verified the published tarball integrity and narrow dependency delta; no application or gate finding remained. Exact corrected-candidate rereview precedes merge.

Pass 2: the independent reviewer approved corrected candidate SHA-256 `14cfa5e57683c55cfad6d8911f08803c026a09c2bc45a0a95d43dc3eee7091ab`, with no remaining audit-scope findings. Both releases' applicable licence text matches SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`. The local exact-text check passes and rejects an incomplete-text negative control. The pre-existing package-name-only licence-gate coverage gap is tracked separately as #4173; manual exact-text verification closes this PR's notice requirement.

Local evidence: frozen install, production audit (zero findings), licence/provenance checks (zero violations), editor-ui static build, production editor bundle and issue/store preflight passed.

## Verification

- `pnpm install --frozen-lockfile --ignore-scripts` after lockfile generation: the committed resolution installs without mutation.
- `pnpm audit --prod`: success with no ignore or severity change.
- `pnpm licence` and `pnpm provenance`: existing G6/G7 gates pass; the installed release and shipped attribution retain the Apache-2.0 option.
- `pnpm exec tsc -b packages/editor-ui`: affected editor and dependency types compile.
- Build the existing `editor-web.js` entry returned by `tools/browser/bundles.mjs` with its production esbuild options: compilation succeeds. Record the sanitizer inputs separately; the vendored-runtime mismatch is #4165, not a claim of this audit repair.
- Run issue preflight with `--check-stock` and `--validate-store`: #4110 resolves uniquely to this ticket and plan.
- Independent review of the exact candidate, then the unchanged protected CI gate on the merge-ready head. Only then merge and close #4110.
- Closure: [PR #4174](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4174) passed the protected CI gate on reviewed head `a36e6525c766e08371d39cf4538ecc2abc9d8c56` and merged as `04d681265b5463148ca83dd2d691d22dcef31854`. Issue #4110 is closed. The separate bundled-runtime repair remains tracked by #4165.
