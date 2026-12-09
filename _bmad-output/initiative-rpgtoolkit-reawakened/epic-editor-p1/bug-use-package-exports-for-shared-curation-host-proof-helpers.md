---
id: 150
type: bug
title: "Use package exports for shared curation host-proof helpers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4510"
tracker_status: done
status: done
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

## Verification

Already fixed on `origin/main` at `f15c43b8f` by PR #4473's correction commits (`cef66a19f` onwards), carried in merge `d543fb529`.

- Explicit subpath exports: `tools/editor-vscode-test/package.json:42-44` (`./curation-fixture`, `./curation-layout-proof`, `./native-curation-journey`).
- The browser proof consumes the package, not relative paths: `tools/browser/tests/editor-tileset-curation.spec.ts:1,10-11` imports only `@tk-reawakened/editor-vscode-test/*`.
- Scoped lint: `pnpm exec eslint tools/browser/tests/editor-tileset-curation.spec.ts` -> exit 0, no `guardrails/no-escaping-relative-import` errors.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4510 closed as completed the same day. No product code change was required.
