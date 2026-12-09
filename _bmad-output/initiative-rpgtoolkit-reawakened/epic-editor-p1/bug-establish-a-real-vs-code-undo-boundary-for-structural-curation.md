---
id: 129
type: bug
title: "Establish a real VS Code Undo boundary for structural curation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4489"
tracker_status: done
status: done
hitl: false
risk: high
---

# Establish a real VS Code Undo boundary for structural curation

## Description

Content-change events leave native workbench edit entries alive. Undo can consume retired entries and mark a saved tab dirty although the model callback does nothing.

## Acceptance Criteria

Verify: Use an actual host history boundary; if the public host cannot safely retire a particular open editor’s history, require that editor closed instead of pretending the stack is retired. Preserve safe open-document support.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S3: `packages/host-vscode/src/custom-editor.ts:303–310`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4489
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The adapter tracks whether native Undo/Redo entries still exist and refuses structural replacement while they do, instead of pretending the host stack was retired: `packages/host-vscode/src/custom-editor.ts:402` (`hasNativeUndoRedoEntries()`), `:405-407` (`curationHistoryRefusal()`).
- Safe open-document support is preserved; only structural curation publication with stranded native history is refused.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:269` — "native edit history stays unsafe for replacement after save and Undo". `node --test packages/host-vscode/test/tileset-curation-host.test.ts` -> 18 pass, 0 fail (524.0 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4489 closed as completed the same day. No product code change was required.
