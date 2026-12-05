---
id: 192
type: bug
title: "Await the delivered native Revert callback before settling curation discard"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4623"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Await the delivered native Revert callback before settling curation discard

## Description and acceptance

VS Code's native command may return before its custom-editor callback has finished. The curator must await delivered guarded Revert completion, preserve its receiving authority and native dirty status, and refuse within a bounded time if no callback arrives. Prove delayed callback settlement, missing callback, and actual workbench behavior.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4623
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; `packages/host-vscode/src/custom-editor.ts:370–400`.
- Epic #1359 has reached its native sub-issue capacity; linked through the Project and this ticket.
