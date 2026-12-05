---
id: 79
type: bug
title: "The curation ISO fixture declares the wrong pixel depth"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4438"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# The curation ISO fixture declares the wrong pixel depth

## Description

The fixture hand-authored detail150 as one byte per pixel while supplying3072 RGB bytes, so writeTileset refused it before either host journey could exercise the editor.

## Acceptance Criteria

The authored ISO fixture must use canonical detail150 metadata and generate a valid3072-byte RGB tile. Both host journeys must get past fixture setup.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4438
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-fixture.ts:32-34` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
