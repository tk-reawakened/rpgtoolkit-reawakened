---
id: 141
type: bug
title: "Check converted persisted ISO and GPH pixels through both hosts"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4501"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Check converted persisted ISO and GPH pixels through both hosts

## Description

ISO output checks only format/count after validating preview; GPH checks only the first opaque pixel and fixtures lack transparency.

## Acceptance Criteria

Verify: Reopen actual saved ISO and both GPH sizes, asserting independent asymmetric pixels and transparency through host publication.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A3: `tools/browser/tests/editor-tileset-curation.spec.ts:337–344; tools/editor-vscode-test/curation-proof.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4501
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
