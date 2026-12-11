---
id: 10
type: story
title: "One saved/unsaved indicator: the tab"
parent: epic-editor-edit-save-model
covers: [E35-R5]
after: [2]
hitl: false
risk: low
tracker_id: "#5022"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5022"
---

# One saved/unsaved indicator: the tab

## Description

Remove per-view saved/unsaved status text (All changes saved, Unsaved changes) where the workbench tab already shows the dirty state, keeping save failures and conflicts where they are shown (audit A15; owner decision 12 as proposed).

## Acceptance Criteria

Verify: In the workbench no editor shows its own saved/unsaved line; the tab's dirty marker changes on edit and save; standalone mounts keep their status; affected tests and specs pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
