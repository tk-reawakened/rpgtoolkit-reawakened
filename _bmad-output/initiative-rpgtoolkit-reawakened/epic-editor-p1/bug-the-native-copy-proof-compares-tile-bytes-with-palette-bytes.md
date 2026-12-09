---
id: 81
type: bug
title: "The native copy proof compares tile bytes with palette bytes"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4440"
tracker_status: done
status: done
hitl: false
risk: medium
---

# The native copy proof compares tile bytes with palette bytes

## Description

The packaged native proof reads `CURATION_NATIVE_ANIMATED`, which is the donor `.tkrtst` palette, into `animationBytes`, then compares both saved `.tkrtle` copies against it. The fixture stores different contract documents at `CURATION_NATIVE_ANIMATED` and `CURATION_NATIVE_ANIMATION`, and the model correctly copies the latter. A correct transfer therefore fails the packaged proof. Read the standalone tile as the exact-byte oracle and keep a separate unchanged-palette assertion.

## Acceptance Criteria

Compare exact created tile bytes with the standalone animated tile and independently preserve the donor palette.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4440
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-proof.ts:320-320` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808`, carried in PR #4473.

- The native copy proof reads the standalone tile as its exact-byte oracle and keeps the donor palette as a separate unchanged assertion: `tools/editor-vscode-test/native-curation-journey.ts:49-50` (`animationBytes` from `CURATION_NATIVE_ANIMATION`, `donorPaletteBefore` from `CURATION_NATIVE_ANIMATED`) and `:83`.
- CI lane: `browser (editor-web)` ran `pnpm browser:test` in run [48386186801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48386186801) at `8cc11e8e1`, success. Log line: check `tools/browser/tests/editor-tileset-curation.spec.ts:514` "browser native curation preserves animated copies and freshly stamps the saved managed brush" (21.1 s), which calls `runNativeCurationCopyProof`. Proof files are byte-identical between `8cc11e8e1` and `2068fc808`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4440 closed as completed the same day. No product code change was required.
