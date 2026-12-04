---
id: 71
type: bug
title: "Production audit blocked by vulnerable DOMPurify"
parent: none
covers: []
after: []
assignee: ""
refined: true
hitl: false
risk: low
severity: P1
tracker_id: "#4038"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4038"
---

# Production audit blocked by vulnerable DOMPurify

## Description

The production dependency audit blocks otherwise unrelated pull requests because Monaco resolves a DOMPurify release covered by a newly published advisory. The production dependency tree must pass the audit without suppressing the advisory or weakening the merge gate.

## Reproduction

1. Use revision `bf38e59f31cebc40279aa9500578874f141da536` or planning-only PR #4037 at `5e8f131f38b125fed0caa8145cb7608f28d39f71`.
2. Install the frozen lockfile and run `pnpm audit --prod`.
3. CI reports DOMPurify 3.4.17 under Monaco, one moderate advisory GHSA-qm7q-q8h9-jg8q, and exits 1. The advisory lists 3.4.18 as the first patched version.

The captured CI failure is the reproduction evidence; no second failing run is needed.

## Cause Hypothesis

The existing narrow dependency override and lockfile still select a release now covered by the advisory. No dependency files changed in the planning PR that exposed it.

## Acceptance Criteria

1. **Audit passes without an exception.** Given a frozen install of the revised production tree, when the production audit runs, then it exits successfully without this advisory, an ignore rule or a weaker severity threshold.
2. **The update stays scoped and attributable.** Given Monaco's resolved dependency and the shipped notices, when their versions and terms are checked, then they agree on the patched release, preserve the Apache-2.0 selection, and do not change Monaco or unrelated dependencies.
3. **Editor integration remains valid.** Given the updated dependency, when the focused editor static check and relevant licence/provenance gates run, then they pass. The existing CI gate must be green before merge.
4. **Or no change is needed, with proof.** If the current remote tip already resolves a patched release and passes the audit, record that evidence rather than introducing a redundant override.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4038
- reproduction — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47191790484/job/144559224524
- advisory — https://github.com/advisories/GHSA-qm7q-q8h9-jg8q
- constraint — ../../docs/guardrails.md, G6

## Notes

- Decision: 2026-12-03, the owner approved fixing this blocker in a separate reviewed PR before merging the starter plan.
- Risk: low; a scoped patch-level dependency update with unchanged application code and existing merge gates. The audit does not establish that this application uses the advisory's vulnerable template configuration.
