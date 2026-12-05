---
id: 182
type: bug
title: "Restore failed-publication curator discard interaction after exact Revert"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4542"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Restore failed-publication curator discard interaction after exact Revert

## Description

The joined UI and model verification fails the actual recovery discard interaction after the exact-Revert and pane-refresh corrections. The same run passed 159 other affected tests.

## Acceptance Criteria

- Preserve the consumer-visible discard interaction and the clean-state, stale-view and held-draft safety contracts.
- Pass the affected panel and model caller tests after the correction.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4542
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; joined verification `bg_1121`, `packages/editor-ui/test/tileset-curation-panel.test.ts:861–879`.
- Epic #1359 native sub-issue limit reached; this issue remains linked through the Project and plan.
