---
id: 51
type: bug
title: "Discarded curation buffers leave reopened documents unable to save"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4410"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Discarded curation buffers leave reopened documents unable to save

## Description

The path-keyed pending curation Save guard survives closing with Don’t save or successful Revert, although its original document instance is gone.

## Acceptance Criteria

Fail a curated Save, discard/reopen or Revert, then edit and save normally; retain the block while the failed buffer still exists.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4410
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R07 is within its existing acceptance scope.
- Review evidence: `workspace.ts:282–285,386–392,802–813` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
