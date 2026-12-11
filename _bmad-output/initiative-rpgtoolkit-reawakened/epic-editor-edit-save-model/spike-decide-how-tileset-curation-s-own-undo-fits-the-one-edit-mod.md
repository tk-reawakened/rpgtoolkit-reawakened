---
id: 9
type: spike
title: "Decide how tileset curation's own undo fits the one edit model"
parent: epic-editor-edit-save-model
covers: [E35-R5]
after: []
hitl: true
risk: low
tracker_id: "#5021"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5021"
---

# Decide how tileset curation's own undo fits the one edit model

## Description

Tileset curation keeps its own Undo/Redo curation draft and Discard accepted unsaved curation, beside the document's Undo. Decide with the owner whether it joins document undo or is documented as a preview's own history, and record the decision (audit A14).

## Acceptance Criteria

Verify: The decision is recorded in docs/editor-features.md and the UX review, with a follow-up story when code changes.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
