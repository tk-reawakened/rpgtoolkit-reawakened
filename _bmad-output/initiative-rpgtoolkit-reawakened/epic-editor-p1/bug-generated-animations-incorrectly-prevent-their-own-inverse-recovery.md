---
id: 99
type: bug
title: "Generated animations incorrectly prevent their own inverse recovery"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4458"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Generated animations incorrectly prevent their own inverse recovery

## Description

The impact scan reads every `.tan` as a legacy consumer, even a planner-owned TAN it just identified. Copy an animated tile with two cels into a palette already used by a scene, rebuild that scene without placing the copy, then review the inverse. The builder emits a TAN for every animated member of that palette; its own frame references are counted as consumers of the slots the inverse would retire, so the unused copy cannot be reversed. Resolve generated provenance and treat this TAN as derived output; still require retention if a real board, scene or animation references it.

## Acceptance Criteria

Treat planner-owned TAN files as derived outputs, but retain allocations when real board, scene or authored animation consumers use them.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4458
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation-impact.ts:397-400` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
