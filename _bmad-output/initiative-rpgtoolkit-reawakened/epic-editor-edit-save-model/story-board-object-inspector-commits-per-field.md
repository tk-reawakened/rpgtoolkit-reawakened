---
id: 3
type: story
title: "Board object inspector commits per field"
parent: epic-editor-edit-save-model
covers: [E35-R3]
after: [1]
hitl: false
risk: medium
tracker_id: "#5015"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5015"
---

# Board object inspector commits per field

## Description

Remove Apply (board.object.apply) and Discard draft from the board object inspector. Each field commits on leaving it through the shared helper, as one undo step (audit A1).

## Acceptance Criteria

Verify: Editing an object's field and leaving it makes one undo step with no Apply. An invalid value blocks Save and offers Discard the unapplied text. The board-objects unit tests and editor-web board specs pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
