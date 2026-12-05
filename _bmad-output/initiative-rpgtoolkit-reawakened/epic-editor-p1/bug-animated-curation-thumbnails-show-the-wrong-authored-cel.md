---
id: 100
type: bug
title: "Animated curation thumbnails show the wrong authored cel"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4459"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Animated curation thumbnails show the wrong authored cel

## Description

An animated tile can list an unused transparent cel first while its timeline begins with a different, opaque cel. The curator previews `cels[0]` and shows that tile as transparent, but generated TAN playback begins with `timeline.frames[0].cel`. Use that frame's cel to show the same static appearance the native tile contract and scene builder use.

## Acceptance Criteria

Preview the first timeline frame’s cel, including when an unused or transparent cel appears first in the authored cel list.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4459
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation.ts:579-583` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
