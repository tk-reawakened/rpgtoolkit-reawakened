---
id: 129
type: bug
title: "Establish a real VS Code Undo boundary for structural curation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4489"
tracker_status: in-progress
status: in-progress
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
