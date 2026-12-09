---
id: 46
type: bug
title: "Curation invalidates its own review after saving an open target"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4405"
tracker_status: done
status: done
hitl: false
risk: high
---

# Curation invalidates its own review after saving an open target

## Description

Retiring saved Undo increments the document revision after the acceptance callback pins it. A successful first open-file Save makes the next target stale.

## Acceptance Criteria

Publish two targets with the first open; preserve exact owned revision transitions and reject intervening user edits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4405
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R02 is within its existing acceptance scope.
- Review evidence: `workspace.ts:499–505,516–524` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The reviewed save refuses when `open.editRevision` no longer equals the pinned `authority.revision`: `packages/editor-model/src/workspace.ts:668`.
- The next target is adopted only when the retired revision is exactly `beforeRevision + 1` and equals the pinned revision: `packages/editor-model/src/workspace.ts:699`.
- Covering test: `packages/editor-model/test/document-history.test.ts:668` — "curation save reports its own saved-Undo revision before publishing the next target". `node --test packages/editor-model/test/document-history.test.ts` -> 61 pass, 0 fail (778.5 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4405 closed as completed the same day. No product code change was required.
