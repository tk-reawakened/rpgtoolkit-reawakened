---
id: 68
type: bug
title: "Curation resolves native identities using legacy Tiles paths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4427"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Curation resolves native identities using legacy Tiles paths

## Description

Native references such as Art/grass.tkrtle are incorrectly expanded under Tiles or the owner folder instead of using workspace-root-relative document identities.

## Acceptance Criteria

Accept valid root and explicitly prefixed nested-game identities; refuse incorrectly unprefixed nested references without guessing.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4427
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R25 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:32–37` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
