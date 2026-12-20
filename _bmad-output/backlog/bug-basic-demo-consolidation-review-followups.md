---
id: 109
type: bug
title: "Installable people-creatures pack omits SpcMove"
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

# Installable people-creatures pack omits SpcMove

## Context

The independent review of PR #4750 (merged `72c6ea367`) found that the installable `content/library/people-creatures` 1.0.0 pack omits the four authored `.spc` files, and its generated Courier `.tem` loses the existing slot-1 move binding. This ticket now owns only that P2 pack-delivery defect; the unrelated P3 findings are tracked in #5148, #5149, #5150 and #5151.

## Acceptance Criteria

1. Add the existing `SpcMove` assets through `build-family-pack.mjs`, `package-library.mjs` and `publish-library.mjs`; map their `.spc` assets to the existing `procedural-special-moves` source.
2. Preserve the Courier template's editor-visible slot-1 binding in the generated and installable `.tem`.
3. Publish a bumped pack version from a fresh staging directory; the shipped pack contains all four `.spc` files and the selected `.tem` retains its slot-1 binding.
4. Keep fresh publication idempotent and prove it with `test-publish-idempotent.mjs`; the starter-people-creatures, content-pack and new-project tests pass.

## Related P3 follow-ups

- #5149 — include the extras-rights proof in required content CI (Epic 28 / #1883).
- #5150 — investigate the failure-level desktop GPU annotation on a passing checks run (Epic 28 / #1883).
- #5151 — reconcile archived-art family byte totals (Epic 33 / #4036).
- #5148 — check intermediate manifest-path symlinks on Windows (Epic 33 / #4036).

## Verification

Run the fresh family-pack build/package/publish path, `test-publish-idempotent.mjs`, `node --test packages/core/test/starter-people-creatures.test.ts packages/editor-model/test/content-pack.test.ts packages/editor-model/test/new-project.test.ts`, and focused ESLint for changed JavaScript files. Required PR CI remains the integration gate.
