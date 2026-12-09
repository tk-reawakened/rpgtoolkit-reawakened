---
id: 174
type: bug
title: "Exercise matching gesture tokens through two real custom-editor receivers"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4534"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Exercise matching gesture tokens through two real custom-editor receivers

## Description

The helper test supplies already-distinct scopes and cannot catch the provider assigning one document-wide scope to two views.

## Acceptance Criteria

- Resolve two views for one document, send matching local gesture tokens, and invoke native Undo callbacks to restore first-view then original values. Restoring shared scopes must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4534
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/host-vscode/test/custom-editor-events.test.ts:46–56`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/host-vscode/test/history-lifecycle.test.ts:515` ("two provider receivers keep matching local gesture tokens in separate native Undo entries (#4534)") resolves two views for one document, sends matching local gesture tokens, and asserts the second Undo restores the first view's bytes before the first restores the original.
- `node --test packages/host-vscode/test/history-lifecycle.test.ts`: 70 pass, 0 fail (638 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4534 closed as completed the same day. No product code change was required.
