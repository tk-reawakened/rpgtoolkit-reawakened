---
title: 'Reconcile archived-art family byte totals'
type: 'bugfix'
ticket: 58
created: '2026-12-14'
status: 'built'
baseline_revision: '5c657058c29e52a0a71692a7bbffeadfa2fcb48c'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 0
context: ['{project-root}/docs/guardrails.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The family manifest's aggregate byte totals for archived lighting, street props and vehicles disagree with their committed pack manifests. The release check catches file-level byte/hash mismatches but does not catch a stale family-level byte total.

**Approach:** Recompute and correct only those three family totals from committed pack manifests, then extend the existing family consistency check to compare every family entry's byte total to its pack manifest. Keep all already-matching rebuilt packs and their content unchanged.

</frozen-after-approval>

## Implementation Notes

One-shot change: the release checker reuses per-pack byte sums for family consistency. Its test supplies an isolated, deliberately drifted family manifest to the real checker and asserts the specific mismatch failure, so removing the checker integration makes the regression fail. Changed the family manifest, checker, and focused test only; the archived family and pack manifests are the committed sources of truth.

## Review Triage Log

- `low` — The initial test covered only the helper, not its use by the release checker. Replaced it with a CLI regression that asserts the checker’s exact drift diagnostic; 2 focused tests pass.
- `low` — The checker re-summed library byte totals already computed during pack validation. It now reuses those totals; only the separate theme manifest total is computed once.
- `low` — The CLI regression used historical byte literals that would break on a legitimate pack update. It now derives the expected total from the committed archived-lighting manifest.
- `low` — A missing alternate manifest was reported as if the canonical file were missing. The diagnostic now names the selected path, and a regression asserts the failure and message.

## Verification

**Commands:**
- `cd media/basic-demo/workbench/props-icons-effects && python3 -m unittest test_family_manifest_check.py` — expected: a deliberately mismatched byte total is rejected.
- `python3 media/basic-demo/workbench/props-icons-effects/check_packs.py` — expected: all family entries agree and the release check succeeds.
