---
id: 109
type: bug
title: "Packaged VS Code cannot read the curator owning-game inventory"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4468"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Packaged VS Code cannot read the curator owning-game inventory

## Description

The actual packaged curation journey opens a named curator but cannot select its donor. The real VS Code adapter correctly reports that safe bounded project reads are unavailable, as docs/editor-features.md:408–410 requires. Curation incorrectly requires the stricter managed-art capability even to read ordinary tilesets and manifests, so its owning-game inventory is empty.

## Acceptance Criteria

Use curation-local size-checked ordinary reads for ordinary inventory, raster samples and receipt verification. Preserve genuine bounded reads for managed artwork sources/dependencies: ordinary cached bytes must not enable that capability. Cover limits, changed sizes, cancellation and project isolation, then pass the actual packaged donor/save/recovery/board-artwork journey without weakening the platform reader.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4468
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: tools/editor-vscode-test/curation-proof.ts first donor selection; packaged proof bg_1038; CurationHostCorrection focused actual-adapter reproduction.
