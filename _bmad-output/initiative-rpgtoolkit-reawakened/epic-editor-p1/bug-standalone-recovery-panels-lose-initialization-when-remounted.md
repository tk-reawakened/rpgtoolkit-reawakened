---
id: 96
type: bug
title: "Standalone recovery panels lose initialization when remounted"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4455"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Standalone recovery panels lose initialization when remounted

## Description

Open a curator from VS Code History, switch tabs, then return. The standalone panel leaves `retainContextWhenHidden` off, so VS Code can recreate the iframe when it becomes visible again. The recreated webview waits for `tileset-curation-initialize`, but the host posts that message only once at panel creation. Use a webview-ready handshake that can restore the current review on remount, or explicitly retain the panel's context.

## Acceptance Criteria

Use a ready handshake or justified retained context to restore the current review when the webview becomes live again.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4455
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/tileset-curation-panel.ts:14-26` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
