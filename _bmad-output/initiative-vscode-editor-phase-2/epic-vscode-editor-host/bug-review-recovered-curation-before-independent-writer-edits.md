---
id: 7
type: bug
title: "Review recovered curation before independent writer edits"
parent: epic-vscode-editor-host
after: []
refined: true
tracker_id: "#4945"
hitl: false
risk: low
---

# Review recovered curation before independent writer edits

## Description

The packaged VS Code curation proof recovers an accepted-but-unsaved TST in a separate writer window, then tries an ordinary pixel edit. The save guard correctly refuses that edit until the exact copy receives a fresh curation review or is explicitly discarded.

## Acceptance Criteria

Verify: The packaged VS Code proof resolves the independent writer's accepted-unsaved buffer through the visible fresh-review flow, verifies the reviewed TST bytes persisted unchanged, then proves the exact independent pixel edit persisted to disk and reaches the downstream #4503 animation scenario. Existing independent recovery copies remain separately previewable and preserve each captured group's identity and hash. No stale-save guard is bypassed. This scoped ticket does not close #4945: its separate quick-open and failure-artifact work remain tracked.

## References

- parent — _bmad-output/initiative-vscode-editor-phase-2/epic-vscode-editor-host/epic-vscode-editor-host.md
- docs/spec/editor/tileset-curation.md#confirmation-failure-and-recovery
- Separate quick-open tracker: #4946
- Blocked dependent: #4503
