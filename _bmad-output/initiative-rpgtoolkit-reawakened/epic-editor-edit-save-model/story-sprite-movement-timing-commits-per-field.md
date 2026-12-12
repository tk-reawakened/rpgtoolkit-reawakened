---
id: 7
type: story
title: "Sprite movement timing commits per field"
parent: epic-editor-edit-save-model
covers: [E35-R3]
after: [1]
hitl: false
risk: low
tracker_id: "#5019"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5019"
---

# Sprite movement timing commits per field

## Description

Replace the Apply timing form in the sprite view with two fields that commit on leaving them (audit A5).

## Acceptance Criteria

Verify: Speed and idle delay each commit on leaving the field as one undo step with no Apply timing button; sprite-view tests and the character browser specs pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
