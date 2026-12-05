---
id: 105
type: bug
title: "Malformed curation requests leave packaged panels permanently busy"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4464"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Malformed curation requests leave packaged panels permanently busy

## Description

Open a native palette, select a tile, and click Duplicate native tile with the destination field still blank. The command is enabled and sends an empty `newTilePath`; the VS Code parser rejects it, and the receive handlers drop it without posting a result. The webview's pending promise never settles, so the curator stays busy and subsequent actions are disabled. Return a correlated error for a recognized curation envelope with invalid fields, and disable commands whose required inputs are missing.

## Acceptance Criteria

A recognized request envelope with valid correlation ID receives an error for malformed fields; disable missing required inputs and keep the panel usable after rejection.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4464
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/native-terrain-text-editor.ts:394-403` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
