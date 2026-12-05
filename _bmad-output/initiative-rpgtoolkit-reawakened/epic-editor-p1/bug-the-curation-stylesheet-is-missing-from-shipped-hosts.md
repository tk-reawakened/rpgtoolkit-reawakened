---
id: 108
type: bug
title: "The curation stylesheet is missing from shipped hosts"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4467"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# The curation stylesheet is missing from shipped hosts

## Description

Real browser screenshots show an unstyled curator with inline controls and stacked sets. The packaged VS Code server reports GET /static/devextensions/dist/tileset-curation.css 404: the imported stylesheet was omitted from explicit browser and extension asset delivery lists.

## Acceptance Criteria

Ship the stylesheet through every existing host asset/copy/precache path. Both real hosts must load the curator grid, show usable side-by-side/stacked content appropriate to available width, preserve visible keyboard focus and avoid whole-panel horizontal clipping. Inspect actual screenshots against the Connected Editor reference.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4467
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: packages/host-vscode/build.mjs; extensions/editor/build.mjs; tools/browser/bundles.mjs and build.mjs; packaged proof bg_1038; real wide/compact curation screenshots.
