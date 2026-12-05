---
id: 60
type: bug
title: "Curation order review hides the actual legacy tile permutation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4419"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curation order review hides the actual legacy tile permutation

## Description

Before and After both enumerate destination slot numbers, so moving tiles can show 1→2→3 on both sides rather than their former identities.

## Acceptance Criteria

For a distinct three-tile permutation, show each former tile’s new slot and independently identify new or edited pixels.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4419
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R17 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts, legacy review order labels` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
