---
id: 130
type: bug
title: "Clear native VS Code dirty state when discarding a failed curation buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4490"
tracker_status: done
status: done
hitl: false
risk: high
---

# Clear native VS Code dirty state when discarding a failed curation buffer

## Description

Discard accepted buffer reverts the model but leaves the native tab dirty after a failed save, prompting a save on close.

## Acceptance Criteria

Verify: Route safe discard through the real host Revert bound to the exact pending revision, retaining later user edits.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S4: `packages/editor-ui/src/tileset-curation-panel.tsx:317; packages/host-vscode/src/custom-editor.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4490
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Discard runs through the workbench's native Revert: `packages/host-vscode/src/custom-editor.ts:573-630`, bound to the exact pending accepted revision at `:1107-1110`; the dirty marker is reasserted only when the discard is refused at `:1779-1805`.
- Covering tests: `packages/host-vscode/test/history-lifecycle.test.ts:574,600`. `node --test packages/host-vscode/test/history-lifecycle.test.ts` -> 70 pass, 0 fail (639.3 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4490 closed as completed the same day. No product code change was required.
