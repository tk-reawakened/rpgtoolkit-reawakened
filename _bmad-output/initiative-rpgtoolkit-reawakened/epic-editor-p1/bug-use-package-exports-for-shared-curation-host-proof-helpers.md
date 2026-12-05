---
id: 150
type: bug
title: "Use package exports for shared curation host-proof helpers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4510"
tracker_status: in-progress
hitl: false
risk: low
---

# Use package exports for shared curation host-proof helpers

## Description

The browser curation proof imports three shared helpers through paths outside its package. This violates G2.3 and blocks lint, including for the newly added visible-caption check.

## Acceptance Criteria

- Expose the fixture, native journey and caption check through explicit exports of the existing proof package.
- Browser callers use those exports, and both proof typechecks and scoped ESLint pass.
- The real browser journey still exercises the shared helpers successfully.

## Evidence

Scoped ESLint in `bg_1076` reported three `guardrails/no-escaping-relative-import` errors in `tools/browser/tests/editor-tileset-curation.spec.ts`. The corrected import/export contract passed both proof typechecks, scoped ESLint and the complete legacy browser journey in `bg_1077`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4510
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
