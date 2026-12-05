---
id: 52
type: bug
title: "Workspace drops native brush checkpoint recovery validation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4411"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Workspace drops native brush checkpoint recovery validation

## Description

The curation environment change stops forwarding revalidateCheckpointCreation supplied by the host. Policy-bound native brush Retry loses its validator.

## Acceptance Criteria

Retry a policy-bound creation through the real workspace and observe the supplied validator and safe write.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4411
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R08 is within its existing acceptance scope.
- Review evidence: `workspace.ts:605–609` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
