---
id: 91
type: bug
title: "Curator preview images violate the packaged editor CSP"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4450"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Curator preview images violate the packaged editor CSP

## Description

The curator creates PNG `data:` URLs for every tile picture and puts them in `<img src>`. Both the ordinary custom-editor and native-scene VS Code HTML restrict `img-src` to `webview.cspSource`, not `data:`, so packaged tile thumbnails and the decoded GPH/ISO previews are blocked. Draw to canvases as the existing tileset browser does, or explicitly support the intended preview URL scheme on both surfaces.

## Acceptance Criteria

Render decoded thumbnails and insertion previews through a CSP-compatible shared canvas path without weakening host CSP; verify real packaged pixels.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4450
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx:98-107` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
