---
id: 187
type: bug
title: "Verify rebuilt donor animation sheet pixels in both host journeys"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4551"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Verify rebuilt donor animation sheet pixels in both host journeys

## Description and acceptance

Proof validates donor TAN and board but not the generated donor TST containing referenced animation frames. Decode and assert its referenced pixels after rebuild in both hosts.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4551
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `tools/editor-vscode-test/native-curation-journey.ts:100–107`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.
