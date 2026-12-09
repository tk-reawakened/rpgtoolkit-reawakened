---
id: 110
type: bug
title: "The packaged curation proof assumes unavailable managed-art reads"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4469"
tracker_status: done
status: done
hitl: false
risk: medium
---

# The packaged curation proof assumes unavailable managed-art reads

## Description

The packaged proof demanded a successful managed-source brush after copying a native tile, although the unchanged VS Code whole-file adapter intentionally cannot provide strict bounded reads. It also seeded that managed palette before the ordinary native-copy phase, causing the complete ownership/encoder review to refuse correctly before the supported operation could be exercised.

## Acceptance Criteria

Run the same ordinary native copy/rebuild assertions through both real hosts. Keep the positive managed-brush reorder, fresh preparation and stamp in the capable browser. In packaged VS Code, introduce managed inputs separately and assert clear refusal with no palette, scene, output or checkpoint mutation. Do not change the platform capability or remove the positive browser proof.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4469
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: Former tools/editor-vscode-test/curation-proof.ts managed brush phase; nativeCurationFixtureFiles seeded ordinary and managed palettes together; docs/editor-features.md:408–410; actual native receiver capability-refusal test.

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- The packaged host runs the ordinary native copy/rebuild proof: `tools/editor-vscode-test/curation-proof.ts:1063-1067`.
- Managed inputs are introduced separately and the refusal is asserted with no mutation: bounded-read status at `:1084,1089`, Stamp disabled at `:1090`, no brush footprint at `:1091`, and managed fixtures/scene/board/output/checkpoint groups unchanged at `:1092-1097`.
- Lane coverage: no CI job sets `TKR_VSCODE_CURATION_PROOF` (`tools/editor-vscode-test/run.mjs:138`), so this packaged assertion is not CI-run; the gap is tracked in #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4469 closed as completed the same day. No product code change was required.
