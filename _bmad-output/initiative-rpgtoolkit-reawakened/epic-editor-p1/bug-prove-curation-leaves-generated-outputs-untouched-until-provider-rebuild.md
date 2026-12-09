---
id: 175
type: bug
title: "Prove curation leaves generated outputs untouched until provider rebuild"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4535"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Prove curation leaves generated outputs untouched until provider rebuild

## Description

The actual host proof checks TST/TAN outputs only after saveScene; an illicit curator write can be hidden by the subsequent legitimate provider rebuild.

## Acceptance Criteria

- Assert initial generated paths absent or byte-identical immediately after curation, then independently verify the provider-generated files in both host callers.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4535
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `tools/editor-vscode-test/native-curation-journey.ts:94–103`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Browser half, CI-executed: `tools/browser/tests/editor-tileset-curation.spec.ts:514` calls `runNativeCurationCopyProof`. Job `browser (editor-web)` 148686705637 (run 48408480830, `122a0dc89`) passed `editor-tileset-curation.spec.ts:514:1` in 19.9 s; the relevant files are byte-identical between `122a0dc89` and `190f605d2`.
- Assertion: `tools/editor-vscode-test/native-curation-journey.ts:58-61` runs `assertGeneratedOutputsAbsent()` before the first publish, and again at `:89` and `:104`, so generated TST/TAN/BRD paths must be absent until the provider rebuild after `saveScene`.
- Packaged half: `tools/editor-vscode-test/curation-proof.ts:8` calls the same proof from the packaged journey, but no CI job sets `TKR_VSCODE_CURATION_PROOF`; lane gap #4915 (`test-infra`).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4535 closed as completed the same day. No product code change was required.
