---
id: 109
type: bug
title: "BASIC DEMO consolidation review follow-ups (P2/P3)"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4870"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4870"
refined: true
hitl: false
risk: low
severity: P2
---

# BASIC DEMO consolidation review follow-ups (P2/P3)

## Context

The independent review of PR #4750 (merged `72c6ea367`) approved with no P0/P1. The review and the merged PR body record these P2/P3 findings as non-blocking.

## Acceptance Criteria

1. **P2 — `people-creatures` pack `SpcMove`.** Add `SpcMove` to `build-family-pack.mjs`, `package-library.mjs` and `publish-library.mjs`, map the `.spc` files to the `procedural-special-moves` source, bump the pack version, republish from a fresh staging pack, and prove the shipped `content/library/people-creatures` pack carries the four `.spc` files plus the slot-1 bindings in the selected `.tem` files. `test-publish-idempotent.mjs`, the content-pack tests and the new-project tests pass.
2. **P3 test-infra — CC0 rights test in CI.** Add `extras-rights.test.mjs` (ideally the whole `tools/content/test` set) to the Node 24 checks lane; the package-level content tests remain the product-path coverage.
3. **P3 test-infra — desktop GPU annotation.** Determine whether the failure-level desktop infrastructure annotation on the passing `checks` run is the known flaky GPU/Electron class; record the evidence and fix or bound it.
4. **P3 — archived family byte totals.** Update `content/library/archived-art.family.json`'s archived-pack byte totals or add a byte-total check; the five rebuilt packs already match.
5. **P3 — `safeFile` Windows path split.** Split manifest paths on `/` or normalize to the platform separator in `tools/content/generate.mjs`, and add a Windows-shaped test if practical.

## Verification

Run the affected pack publishers, `test-publish-idempotent.mjs`, `pnpm lint`, the content-pack/new-project tests, and a focused Windows path test for the `safeFile` change. This ticket does not block the merged consolidation.
