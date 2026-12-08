---
id: 81
type: bug
title: "The native copy proof compares tile bytes with palette bytes"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4440"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# The native copy proof compares tile bytes with palette bytes

## Description

The packaged native proof reads `CURATION_NATIVE_ANIMATED`, which is the donor `.tkrtst` palette, into `animationBytes`, then compares both saved `.tkrtle` copies against it. The fixture stores different contract documents at `CURATION_NATIVE_ANIMATED` and `CURATION_NATIVE_ANIMATION`, and the model correctly copies the latter. A correct transfer therefore fails the packaged proof. Read the standalone tile as the exact-byte oracle and keep a separate unchanged-palette assertion.

## Acceptance Criteria

Compare exact created tile bytes with the standalone animated tile and independently preserve the donor palette.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4440
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-proof.ts:320-320` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
