---
type: story
title: "Editor toolbar: too many unrelated controls and duplicate save actions"
parent: "epic-board-authoring"
covers: ["CAP-15", "CAP-18"]
after: []
hitl: false
risk: medium
tracker_id: "#5006"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5006"
---

# Editor toolbar: too many unrelated controls and duplicate save actions

## Description
Organize the workbench toolbar into navigation, file, run and context controls. Remove the duplicate visible save affordance without removing Save All from the File menu or command palette. Keep Run beside its setup chooser and edit action, and keep Return to board separate and available only when a board visit can be returned to. Buttons invoke registered commands rather than duplicating action code.

## Verify
The workbench presents only one Save button; Save and Save All remain available from File and the command palette. Run, the setup picker and setup edit control appear as a group. Return to board remains a context control and is absent when no return is possible. Tests retain coverage for save-all persistence and return-to-board flows.

## References
- T-01, T-06 and T-07 — `docs/editor-features.md`
- ADR 0038 — `docs/adr/0038-every-editor-action-is-a-registered-command.md`

## Boundaries

No action implementation, save semantics, setup semantics or return-to-board applicability changes.
