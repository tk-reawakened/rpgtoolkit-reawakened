---
id: 139
type: bug
title: "Recover the newly failed TST checkpoint in the packaged proof"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4499"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Recover the newly failed TST checkpoint in the packaged proof

## Description

Selecting the last newest-first recovery card chooses the older partial-export group; both contain the TST path, so the proof checks the wrong recovery.

## Acceptance Criteria

Verify: Select the newly captured group by identity, require fresh index consent and verify the new restores link and original owner.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A1: `tools/editor-vscode-test/curation-proof.ts:305–314`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4499
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).
