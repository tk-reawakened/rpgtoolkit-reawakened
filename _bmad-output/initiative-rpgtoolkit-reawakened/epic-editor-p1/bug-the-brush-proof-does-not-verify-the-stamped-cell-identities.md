---
id: 84
type: bug
title: "The brush proof does not verify the stamped cell identities"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4443"
tracker_status: in-progress
status: in-progress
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
