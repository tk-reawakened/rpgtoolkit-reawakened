---
id: 178
type: bug
title: "Challenge generated output claims appearing after recovery protection is written"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4538"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Challenge generated output claims appearing after recovery protection is written

## Description

The marker test changes claims before Confirm; the existing afterProtection case revokes a receiver but does not exercise late generated ownership.

## Acceptance Criteria

- Insert a pending output claim in afterProtection and prove target bytes and write receipt remain unchanged. A prepare-only output check must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4538
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-model/test/tileset-curation.test.ts:553–575`.
