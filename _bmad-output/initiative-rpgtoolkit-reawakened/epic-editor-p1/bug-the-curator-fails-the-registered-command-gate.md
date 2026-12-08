---
id: 106
type: bug
title: "The curator fails the registered-command gate"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4465"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# The curator fails the registered-command gate

## Description

The tile-selection button dispatches its registered selection command but lacks the command-check selection classification. The joined command gate reports one prohibited own-action control in the new panel.

## Acceptance Criteria

Classify this actual row selection without adding an allowlist exception. The command guard and panel selection/command tests must pass.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4465
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: packages/editor-ui/src/tileset-curation-panel.tsx:266–268; joined command-check output.
