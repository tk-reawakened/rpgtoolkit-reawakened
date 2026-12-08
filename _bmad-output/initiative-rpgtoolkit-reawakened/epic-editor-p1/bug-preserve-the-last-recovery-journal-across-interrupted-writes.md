---
id: 209
type: bug
title: "Preserve the last recovery journal across interrupted writes"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4767"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Preserve the last recovery journal across interrupted writes

## Description and acceptance

A journal refresh can truncate or partially overwrite the only retained copy before failing. Preserve the last complete recovery snapshot and its curation authority when a write is interrupted; a torn write must not be mistaken for authorized cleanup. Verify with an injected partial write and a restart without a workbench backup.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4767
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `52808418`, `packages/host-vscode/src/extension.ts:184–193,235–238` and `packages/host-vscode/src/custom-editor.ts:1481–1489`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through this ticket.
