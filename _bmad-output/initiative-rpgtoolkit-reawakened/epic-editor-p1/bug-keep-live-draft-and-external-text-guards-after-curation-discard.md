---
id: 181
type: bug
title: "Keep live draft and external-text guards after curation discard"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4541"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Keep live draft and external-text guards after curation discard

## Description

Parent review caught a path-scoped exception that bypassed savedRefusal whenever current bytes matched disk after a previous discard. It ignored new held gestures and authoritative external text, and addressed a dirty-state symptom rather than the binary Revert cause.

## Acceptance Criteria

- Remove the eligibility exception. Fix the actual reverted dirty state, then prove new held drafts and externally authoritative text still refuse structural curation after an earlier discard.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4541
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; `packages/editor-model/src/tileset-curation.ts:140–153 (uncommitted #4531 correction, snapshot 3544)`.
- [Explicit discard and authoritative-buffer contract](../../../docs/spec/editor/tileset-curation.md#confirmation-failure-and-recovery).
