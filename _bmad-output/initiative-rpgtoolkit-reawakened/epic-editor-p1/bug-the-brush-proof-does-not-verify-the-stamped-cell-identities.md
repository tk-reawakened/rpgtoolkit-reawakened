---
id: 84
type: bug
title: "The brush proof does not verify the stamped cell identities"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4443"
tracker_status: done
status: done
hitl: false
risk: medium
---

# The brush proof does not verify the stamped cell identities

## Description

After stamping, the packaged proof expects a bare `curation-native-brush-output.tst` entry, but the slot planner emits `curation-native-brush-output.tst1` and `curation-native-brush-output.tst2` for these still members. The original scene already has three nonzero cells, so its nonzero-cell count also cannot verify stamping. After the scene build completes, resolve each cell through the LUT and assert the two brush references and the unchanged middle cell.

## Acceptance Criteria

Resolve generated board cells through the LUT and assert both numbered brush slots plus the unchanged middle cell.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4443
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-proof.ts:393-397` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808`, carried in PR #4473.

- The brush proof resolves each stamped cell through the board LUT and asserts the two brush references and the unchanged middle cell: `tools/editor-vscode-test/native-curation-journey.ts:184-189`, with the saved output's two tile identities at `:189`.
- CI lane: `browser (editor-web)` ran `pnpm browser:test` in run [48386186801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48386186801) at `8cc11e8e1`, success. Log line: check `tools/browser/tests/editor-tileset-curation.spec.ts:514` "browser native curation preserves animated copies and freshly stamps the saved managed brush" (21.1 s), which calls `runManagedCurationBrushProof`. Proof files are byte-identical between `8cc11e8e1` and `2068fc808`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4443 closed as completed the same day. No product code change was required.
