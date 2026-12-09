---
id: 78
type: bug
title: "Curation host proofs are omitted from static verification"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4437"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curation host proofs are omitted from static verification

## Description

Both proof typechecks reported success without compiling the new curation entry points. The first browser run stopped at a missing filesystem import; including its dependency graph exposed missing core fixture imports too.

## Acceptance Criteria

The existing browser and packaged VS Code proof typechecks include their curation entry points and dependencies. Both typechecks pass, and the real host journeys reach and verify their curation interactions rather than failing during fixture setup.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4437
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this correction completes its required host verification.
- Evidence: `tools/browser/tsconfig.tests.json:16`, `tools/editor-vscode-test/tsconfig.test.json:11`, and the browser proof's `ReferenceError: readdirSync is not defined` on 2026-12-05.

## Verification

Already fixed on `origin/main` at `2068fc808`, carried in PR #4473.

- Static verification includes the curation entry points: `tools/browser/tsconfig.tests.json:16` lists `tests/editor-tileset-curation.spec.ts`, and `tools/editor-vscode-test/tsconfig.test.json:11` lists `curation-proof.ts` with its dependency graph.
- `pnpm exec tsc -p tools/browser/tsconfig.tests.json` and `pnpm exec tsc -p tools/editor-vscode-test/tsconfig.test.json` both exit 0 on `2068fc808`.
- The browser host journey then reaches its curation interactions rather than failing in fixture setup: tests at `tools/browser/tests/editor-tileset-curation.spec.ts:160,303,439,514` are green in CI run `48386186801` (`browser (editor-web)` at `8cc11e8e1`).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4437 closed as completed the same day. No product code change was required.
