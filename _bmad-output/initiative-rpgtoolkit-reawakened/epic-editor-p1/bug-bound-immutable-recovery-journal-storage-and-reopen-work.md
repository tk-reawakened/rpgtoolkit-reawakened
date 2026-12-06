---
id: 210
type: bug
title: "Bound immutable recovery journal storage and reopen work"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4777"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Bound immutable recovery journal storage and reopen work

## Description and acceptance

Immutable recovery snapshots must remain discoverable without reading every retired or superseded payload on each open. Bound storage and reopen work while retaining independent unsaved branches; never reclaim a snapshot that another window may still need. Verify deterministic storage and read counts through a long edit chain, retirement, restart, and concurrent readers.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4777
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of the in-progress PR #4473 branch-aware journal, `packages/host-vscode/src/recovery-branches.ts`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through this ticket.
