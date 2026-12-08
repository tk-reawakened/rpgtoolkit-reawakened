---
id: 177
type: bug
title: "Prove terrain-panel close aborts pending brush reads and subscriptions"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4537"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Prove terrain-panel close aborts pending brush reads and subscriptions

## Description

Existing close tests do not start pending brush preparation. Removing cancellation retains reader subscriptions until a blocked enumeration completes.

## Acceptance Criteria

- Pause filesystem enumeration, dispose the panel, and observe cancellation/subscription release before allowing the read to settle. Removing disposal cancellation must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4537
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/native-terrain-text-editor.ts:230–245,456–459`.
