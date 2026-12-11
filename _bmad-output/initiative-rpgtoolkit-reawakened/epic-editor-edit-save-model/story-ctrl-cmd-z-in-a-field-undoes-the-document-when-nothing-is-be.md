---
id: 8
type: story
title: "Ctrl/Cmd+Z in a field undoes the document when nothing is being typed"
parent: epic-editor-edit-save-model
covers: [E35-R4]
after: [1]
hitl: false
risk: medium
tracker_id: "#5020"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5020"
---

# Ctrl/Cmd+Z in a field undoes the document when nothing is being typed

## Description

In every host, Ctrl/Cmd+Z and Redo in a field that holds no typed draft run document Undo/Redo; while it holds typed text the browser's text undo runs (audit A13; owner decision 13 as proposed).

## Acceptance Criteria

Verify: Browser spec: type in a field, Tab, focus another field, press Ctrl/Cmd+Z, and the document change is undone; typing then Ctrl/Cmd+Z before leaving undoes only the text.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
- packages/host-web/src/document-actions.ts
