---
id: 90
type: bug
title: "Recovery and History reopen a still-closed curator snapshot"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4449"
tracker_status: done
status: done
hitl: false
risk: high
---

# Recovery and History reopen a still-closed curator snapshot

## Description

Cancel the curator and then choose a protected saved version from VS Code History in the same game. Cancel sets the cached session's `closed` flag, but only the `open` action clears it. The `history-review` or `recover` request can successfully prepare a fresh review and still return `closed: true`; the panel calls `onClose` on that snapshot and disposes the review before it can be confirmed.

## Acceptance Criteria

After Cancel, fresh history-review and recover requests must reopen the cached session and remain visible through confirmation.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4449
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation.ts:635-644` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Acceptance refuses a target whose instance/revisions no longer match the reviewed evidence: `packages/editor-model/src/tileset-curation.ts:631`.
- Covering test: `packages/editor-model/test/tileset-curation.test.ts:277` — "cached session reopens both recovery and protected history and never infers historical identities from duplicate pixels". `node --test packages/editor-model/test/tileset-curation.test.ts` -> 58 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4449 closed as completed the same day. No product code change was required.
