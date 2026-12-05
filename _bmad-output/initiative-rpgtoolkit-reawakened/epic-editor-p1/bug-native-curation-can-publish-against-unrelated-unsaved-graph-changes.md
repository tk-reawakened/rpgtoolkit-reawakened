---
id: 74
type: bug
title: "Native curation can publish against unrelated unsaved graph changes"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4433"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Native curation can publish against unrelated unsaved graph changes

## Description

Proposal validation consumes authoritative unsaved native palettes/tiles/artwork even when those documents are not publication targets. An unsaved palette can also hide its still-saved generated-output claim.

## Acceptance Criteria

Require affected native graph inputs to be saved/closed and retain both saved and unsaved output claims before allowing legacy edits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4433
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R32 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts, native proposal review and generated-output claim scan` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
