---
id: 66
type: bug
title: "Explicitly adopted curation copies cannot satisfy remaining prerequisites"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4425"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Explicitly adopted curation copies cannot satisfy remaining prerequisites

## Description

Adoption of a byte-matching unreceipted copy records a notice but omits its unchanged prerequisite target, preventing the pending palette write.

## Acceptance Criteria

Adopt the exact existing copy, resume the palette without rewriting the copy, and never grant a creation receipt or deletion eligibility.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4425
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R23 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:133–136,234–239` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
