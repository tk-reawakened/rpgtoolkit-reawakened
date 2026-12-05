---
id: 110
type: bug
title: "The packaged curation proof assumes unavailable managed-art reads"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4469"
tracker_status: in-progress
status: in-progress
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
