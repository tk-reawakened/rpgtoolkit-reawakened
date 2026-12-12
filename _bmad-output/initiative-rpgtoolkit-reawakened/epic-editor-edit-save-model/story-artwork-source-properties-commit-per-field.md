---
id: 5
type: story
title: "Artwork source properties commit per field"
parent: epic-editor-edit-save-model
covers: [E35-R3]
after: [1]
hitl: false
risk: medium
tracker_id: "#5017"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5017"
---

# Artwork source properties commit per field

## Description

Replace the per-property Apply buttons and the Discard unapplied changes line in the artwork source view with commit on leaving the field, and let Save settle typed text instead of being disabled by drafts (audit A3).

## Acceptance Criteria

Verify: Editing an artwork property and leaving it commits one undo step; Save with text still being typed saves it; artwork-source tests and the editor-artwork browser spec pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
