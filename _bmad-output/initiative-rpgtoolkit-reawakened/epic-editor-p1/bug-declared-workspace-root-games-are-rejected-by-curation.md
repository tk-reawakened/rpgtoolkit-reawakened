---
id: 95
type: bug
title: "Declared workspace-root games are rejected by curation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4454"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Declared workspace-root games are rejected by curation

## Description

A valid `Main/*.gam` with an empty project path owns the workspace-root `Boards/` and `Tiles/` folders according to `projectLayoutOwnerForDocumentPath`. The VS Code factory rejects that owner solely because `projectFolder` is empty, even though schema 4 explicitly accepts it. Opening a board in such a declared game cannot start legacy curation; distinguish an absent or invalid game declaration from its valid empty folder spelling.

## Acceptance Criteria

Distinguish a valid empty project-folder spelling from a missing game declaration; allow declared root-layout legacy and native curation.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4454
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/custom-editor.ts:1045-1049` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
