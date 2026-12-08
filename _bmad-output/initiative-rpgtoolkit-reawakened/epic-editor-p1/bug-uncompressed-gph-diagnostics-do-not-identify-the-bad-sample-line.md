---
id: 98
type: bug
title: "Uncompressed GPH diagnostics do not identify the bad sample line"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4457"
tracker_status: in-progress
status: in-progress
hitl: false
risk: high
---

# Uncompressed GPH diagnostics do not identify the bad sample line

## Description

A complete 16×16 uncompressed GPH followed by a 257th sample is refused, but the error offset is set to the first sample rather than the extra token, and the session displays only the message, which contains no line. The author sees the file and count but cannot locate the bad input. Report the first extra token's physical line (or end-of-input for missing samples) in the displayed diagnostic, as the RLE branch already does.

## Acceptance Criteria

Display the first extra token’s physical line or the missing-sample end-of-input line together with the offending file.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4457
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation-legacy.ts:403-405` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
