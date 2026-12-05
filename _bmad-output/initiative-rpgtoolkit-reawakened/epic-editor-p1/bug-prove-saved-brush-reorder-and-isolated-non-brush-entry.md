---
id: 144
type: bug
title: "Prove saved brush reorder and isolated non-brush entry"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4504"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Prove saved brush reorder and isolated non-brush entry

## Description

The stamp is identical before/after reorder and the browser starts with a brush-compatible palette, so stale saved order and gated non-brush entry can pass.

## Acceptance Criteria

Verify: Reopen reversed membership with unchanged slots before fresh preparation; seed browser ordinary phase without managed palette and add it only for brush proof.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A6: `tools/editor-vscode-test/native-curation-journey.ts:106–113; tools/browser/tests/editor-tileset-curation.spec.ts:362–365`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4504
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
