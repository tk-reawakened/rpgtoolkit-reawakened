---
id: 107
type: bug
title: "Curated tilesets leave the open board showing old pixels"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4466"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curated tilesets leave the open board showing old pixels

## Description

The real browser curation proof saved an insertion changing curation-a.tst2 from blue to green, but the already rendered reference board remained blue after leaving and reopening the curator. Saved bytes were correct. The prior proofs omitted this composed-board and artwork-return assertion, allowing the stale consumer to escape.

## Acceptance Criteria

In both actual hosts, warm a board reference before curation, publish an insertion changing its visible color, assert the new composed pixel, visit that exact tile in artwork, return to the same unchanged board, and assert its refreshed pixel. Keep a boundary reference too.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4466
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: tools/browser/tests/editor-tileset-curation.spec.ts:188; local browser run expected [31,177,83,255], received [23,71,199,255]; curation-reference.brd bytes unchanged.
