---
id: 145
type: bug
title: "Verify all managed-refusal outputs and checkpoint manifests stay unchanged"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4505"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Verify all managed-refusal outputs and checkpoint manifests stay unchanged

## Description

Refusal proof omits generated TSTs and checks only a projected checkpoint list.

## Acceptance Criteria

Verify: Assert managed output remains absent, existing ordinary output remains byte-identical and full checkpoint manifests are unchanged.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A7: `tools/editor-vscode-test/curation-proof.ts:391–394`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4505
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed in code on `origin/main` at `f15c43b8f` by commits `cef66a19f` and `d8d6f3e20` carried in PR #4473. The packaged lane that runs this proof is not CI-executed; its lane gap is tracked in #4915.

- Managed-refusal proof snapshots the managed fixtures, native scene, board, ordinary generated output and full checkpoint group list before the refusal, then asserts all unchanged: `tools/editor-vscode-test/curation-proof.ts:1067-1098`.
- Generated managed brush output remains absent: `:1075` and `:1096` (`readBacking(CURATION_NATIVE_BRUSH_OUTPUT)` rejects with ENOENT).
- Existing ordinary output remains byte-identical: `:1095` (`CURATION_NATIVE_OUTPUT` equals `ordinaryOutputBeforeRefusal`); full manifests unchanged at `:1097` (`readCheckpointGroups()` deep-equals `historyBeforeRefusal`); every managed fixture byte-identical at `:1092`.
- Not CI-gated: no workflow sets `TKR_VSCODE_CURATION_PROOF` — see #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4505 closed as completed the same day. No product code change was required.
