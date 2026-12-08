---
id: 77
type: bug
title: "Curation commands stay busy after their first request"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4436"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curation commands stay busy after their first request

## Description

The request busy counter is incremented but not decremented, so later registered commands remain disabled. The real-model multi-step donor proof exposed the stalled command sequence.

## Acceptance Criteria

Run repeated real-model selection, transfer, review, and publication commands; each completed request releases busy state.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4436
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R35 is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx, request completion` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
