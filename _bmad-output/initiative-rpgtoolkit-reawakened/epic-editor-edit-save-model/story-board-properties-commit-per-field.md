---
id: 4
type: story
title: "Board properties commit per field"
parent: epic-editor-edit-save-model
covers: [E35-R3]
after: [1]
hitl: false
risk: medium
tracker_id: "#5016"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5016"
---

# Board properties commit per field

## Description

Remove Apply (board.settings.apply) and Discard properties draft from board properties; each field commits on leaving it through the shared helper (audit A2).

## Acceptance Criteria

Verify: Changing a board property and leaving the field makes one undo step with no Apply; an invalid value blocks Save; board-properties tests and board settings browser specs pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
