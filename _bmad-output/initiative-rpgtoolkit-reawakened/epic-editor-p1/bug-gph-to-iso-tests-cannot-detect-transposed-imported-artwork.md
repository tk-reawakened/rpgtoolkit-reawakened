---
id: 73
type: bug
title: "GPH-to-ISO tests cannot detect transposed imported artwork"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4432"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# GPH-to-ISO tests cannot detect transposed imported artwork

## Description

The GPH ISO fixture is entirely transparent and checks only count and byte length, so bypassing the row-major conversion is invisible. This is a static coverage gap, not an observed production pixel failure.

## Acceptance Criteria

Import asymmetric 16×16 GPH artwork and assert independently expected diamond positions and transparency; verify a transpose mutation fails.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4432
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R30 is within its existing acceptance scope.
- Review evidence: `test/tileset-curation-legacy.test.ts:236–242` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
