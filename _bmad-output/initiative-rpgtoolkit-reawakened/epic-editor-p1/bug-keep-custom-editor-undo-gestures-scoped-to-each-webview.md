---
id: 154
type: bug
title: "Keep custom-editor Undo gestures scoped to each webview"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4514"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Keep custom-editor Undo gestures scoped to each webview

## Description

The curation correction changed the coalescing prefix to the shared document identity. Split webviews generate independent local counters, so same-field gestures can collapse into one native Undo entry. Evidence: d8d6f3e204, packages/host-vscode/src/custom-editor.ts:1289-1298 and document-bridge.ts:256-265; three independent review lenses. Restore per-webview scope and prove two views with equal local gesture tokens remain separate Undo actions.

## Acceptance Criteria

- Equal local gesture IDs from separate webviews produce separate native Undo entries.
- Curator ownership remains scoped to its receiver without changing gesture namespaces.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4514
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commits `cef66a19f` and `d8d6f3e20` (*fix(editor): close curation review and host recovery gaps*; *fix(editor): harden curation recovery and receiving lifetimes*), carried in PR #4473.

- Undo coalescing is scoped per webview, not per document identity: `packages/host-vscode/src/custom-editor.ts:1873` builds the scope as `webview:` plus a per-webview counter (`nextWebviewEditScope`), applied to each editor host request at `:1882`; the shared-document prefix no longer reaches the native undo stack (`packages/host-vscode/src/document-bridge.ts:256-265`).
- Covering test: `packages/host-vscode/test/history-lifecycle.test.ts:515` ("two provider receivers keep matching local gesture tokens in separate native Undo entries (#4534)") asserts two receivers with the same `coalesce: "typing"` token register two native Undo entries, and that undoing the second restores the first receiver's bytes while undoing the first restores the original. `node --test packages/host-vscode/test/history-lifecycle.test.ts` -> 70 pass, 0 fail (611.3 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4514 closed as completed the same day. No product code change was required.
