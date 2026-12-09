---
id: 155
type: bug
title: "Cancel native brush reads when disposing the terrain editor panel"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4515"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Cancel native brush reads when disposing the terrain editor panel

## Description

Adding curator lease release replaced rather than retained cancelBrushRequests in native scene panel disposal. In-flight brush preparation/stamp reads and subscriptions remain active until their awaited work completes. Evidence: d8d6f3e204, packages/host-vscode/src/native-terrain-text-editor.ts:456-461 and controllers at :230-243; blind and verification reviews. Retain both lease release and brush cancellation; assert actual abort on close.

## Acceptance Criteria

- Disposing a terrain panel aborts pending brush reads and releases the curator lease.
- Late completion cannot publish stale brush results after disposal.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4515
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commits `cef66a19f` and `d8d6f3e20`, carried in PR #4473.

- Panel disposal retains both the curation lease release and brush cancellation: `packages/host-vscode/src/native-terrain-text-editor.ts:457-462` (`target.cancelBrushRequests?.()` before releasing the curation port); the cancellation set for in-flight reads is defined at `:172-179` and `:230-243`.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:569` ("disposing the native scene cancels an in-flight brush enumeration and releases its subscriptions (#4537)") holds the enumeration open, disposes the panel, asserts both workspace subscriptions are released immediately while the read is still held, then resolves and asserts no bounded asset read ever started. `node --test packages/host-vscode/test/tileset-curation-host.test.ts` -> 18 pass, 0 fail (511.5 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4515 closed as completed the same day. No product code change was required.
