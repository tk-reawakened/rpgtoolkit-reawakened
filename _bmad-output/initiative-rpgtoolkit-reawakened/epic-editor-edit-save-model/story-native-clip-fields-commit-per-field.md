---
id: 6
type: story
title: "Native clip fields commit per field"
parent: epic-editor-edit-save-model
covers: [E35-R3]
after: [1]
hitl: false
risk: low
tracker_id: "#5018"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5018"
---

# Native clip fields commit per field

## Description

Replace Set canvas width, Set canvas height and Apply delay, and the Discard unapplied changes line, in the native clip view with commit on leaving the field (audit A4).

## Acceptance Criteria

Verify: Each clip field commits on leaving it as one undo step with no Set or Apply button; an invalid value blocks Save; native-clip tests pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-edit-save-model/epic-editor-edit-save-model.md
