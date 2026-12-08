---
id: 85
type: bug
title: "Packaged curation proof selectors target the wrong browsing context"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4444"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Packaged curation proof selectors target the wrong browsing context

## Description

The packaged proof locates `.tkr-board` and the Tileset browser on the top-level Playwright `Page`, although the board is mounted in a VS Code webview iframe. The board visibility assertion never reaches the browser command. Reacquire the visible board frame on each open, as the proof already does for the artwork editor, and scope both the browser and curator locators to it.

The real post-restart donor edit also exposed retained inactive webviews: an inner artwork canvas can report visible while its enclosing native tab is hidden. Check every enclosing frame before choosing either the artwork or board surface; do not force pointer events through an obscuring active webview.

## Acceptance Criteria

Reacquire the actual visible board or artwork webview frame on every open, checking its enclosing frames, and scope browser and curator interactions to it, including after restart and when two tilesets remain open.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4444
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-proof.ts:69-76` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
- Additional real-host evidence: `bg_1103`, `local://750.log`, donor canvas click intercepted by the active webview while the proof selected an inactive retained frame.
