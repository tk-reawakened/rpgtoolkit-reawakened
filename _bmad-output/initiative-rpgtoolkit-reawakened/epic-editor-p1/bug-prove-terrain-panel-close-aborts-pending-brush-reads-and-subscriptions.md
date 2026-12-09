---
id: 177
type: bug
title: "Prove terrain-panel close aborts pending brush reads and subscriptions"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4537"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Prove terrain-panel close aborts pending brush reads and subscriptions

## Description

Existing close tests do not start pending brush preparation. Removing cancellation retains reader subscriptions until a blocked enumeration completes.

## Acceptance Criteria

- Pause filesystem enumeration, dispose the panel, and observe cancellation/subscription release before allowing the read to settle. Removing disposal cancellation must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4537
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/src/native-terrain-text-editor.ts:230–245,456–459`.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Panel disposal retains both the curation lease release and brush cancellation: `packages/host-vscode/src/native-terrain-text-editor.ts:136` (`target.cancelBrushRequests?.()`) and the request set at `:172-178`.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:569` holds the enumeration open, disposes the native scene, asserts both workspace subscriptions are released immediately while the read is still held, then resolves and asserts no bounded asset read ever started.
- `node --test packages/host-vscode/test/tileset-curation-host.test.ts packages/host-vscode/test/history-lifecycle.test.ts` -> 88 pass, 0 fail (619 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4537 closed as completed. No product code change was required.
