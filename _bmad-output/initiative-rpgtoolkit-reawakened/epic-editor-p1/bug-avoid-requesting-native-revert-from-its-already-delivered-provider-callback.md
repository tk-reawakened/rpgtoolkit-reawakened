---
id: 167
type: bug
title: "Avoid requesting native Revert from its already-delivered provider callback"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4527"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Avoid requesting native Revert from its already-delivered provider callback

## Description

Direct workbench Revert on a pending curation buffer calls discardCurationPending, which asks the workbench to issue Revert again while the original callback remains outstanding.

## Acceptance Criteria

- Run guarded discard directly inside the delivered callback, while curator-originated discard still travels through native Revert. Prove no nested workbench request and retained guards.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4527
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/custom-editor.ts:1227–1233`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/host-vscode/test/history-lifecycle.test.ts:574` ("Workbench Revert clears only the discarded curation guard and never asks again") asserts `workbenchReverts == 0` for the delivered native Revert callback, while curator-originated discard still asks once at `:600`.
- `node --test packages/host-vscode/test/history-lifecycle.test.ts`: 70 pass, 0 fail (638 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4527 closed as completed the same day. No product code change was required.
