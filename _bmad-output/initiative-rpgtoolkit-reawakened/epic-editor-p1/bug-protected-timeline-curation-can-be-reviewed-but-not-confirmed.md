---
id: 47
type: bug
title: "Protected timeline curation can be reviewed but not confirmed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4406"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Protected timeline curation can be reviewed but not confirmed

## Description

The timeline review does not retain its source entry ID. Non-initial checkpoint preparation rejects its null restores link.

## Acceptance Criteria

Review and confirm a protected timeline version through the real session, retaining the selected entry ID.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4406
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R03 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:399–405` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
