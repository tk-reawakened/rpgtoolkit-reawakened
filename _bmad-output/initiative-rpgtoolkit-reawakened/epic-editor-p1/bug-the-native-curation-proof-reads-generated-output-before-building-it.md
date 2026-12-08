---
id: 82
type: bug
title: "The native curation proof reads generated output before building it"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4441"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# The native curation proof reads generated output before building it

## Description

The packaged proof reads `CURATION_NATIVE_OUTPUT` before it invokes Scene Save. The fixture seeds only the source documents, the curation commit writes the copied tiles and palette, and its `reload-assets` message only reloads inventory. Generated files are written by `buildSavedRevision` on Scene Save. Close the curator, save, wait for the successful build, then inspect the TST and board; the current ordering reads an absent or stale output.

## Acceptance Criteria

Close the curator, save the scene, await actual build completion, then verify generated tiles and placed cells.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4441
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-proof.ts:362-369` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
