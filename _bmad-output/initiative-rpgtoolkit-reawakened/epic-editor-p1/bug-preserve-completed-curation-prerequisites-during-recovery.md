---
id: 43
type: bug
title: "Preserve completed curation prerequisites during recovery"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4402"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Preserve completed curation prerequisites during recovery

## Description

Remaining recovery duplicates completed copy targets and attempts to rewrite them instead of verifying their persisted receipt before publishing dependent palettes.

## Acceptance Criteria

After a successful native copy and failed palette write, fresh linked recovery completes while writes to the copied file are refused. Each prerequisite appears once and retains its dependency edge. An accepted-but-unsaved buffer still follows normal Save rather than being treated as persisted.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4402
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
- `packages/editor-model/test/tileset-curation.test.ts`: copied-file write refusal during remaining recovery.
- `packages/editor-model/test/document-history.test.ts`: failed accepted Save, newer edits, and fresh review.
