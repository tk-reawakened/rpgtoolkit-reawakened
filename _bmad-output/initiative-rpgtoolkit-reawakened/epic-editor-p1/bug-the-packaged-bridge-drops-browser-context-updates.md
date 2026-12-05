---
id: 88
type: bug
title: "The packaged bridge drops browser-context updates"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4447"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# The packaged bridge drops browser-context updates

## Description

Changing the source, selected tile or scroll position in a packaged custom editor sends a `browser-context` message without a `requestId`. Removing its guard branch makes it fail the generic ID check before `handleEditorHostRequest` can update the canonical browser session. Open artwork from a board and return: the receiving editor can no longer recover the board's new browser selection from the host session.

## Acceptance Criteria

Accept ID-free browser-context updates through their validated branch and preserve source, selection and scroll across linked editor visits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4447
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/document-bridge.ts:570-575` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
