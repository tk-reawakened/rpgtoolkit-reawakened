---
id: 51
type: bug
title: "Discarded curation buffers leave reopened documents unable to save"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4410"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Discarded curation buffers leave reopened documents unable to save

## Description

The path-keyed pending curation Save guard survives closing with Don’t save or successful Revert, although its original document instance is gone.

## Acceptance Criteria

Fail a curated Save, discard/reopen or Revert, then edit and save normally; retain the block while the failed buffer still exists.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4410
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R07 is within its existing acceptance scope.
- Review evidence: `workspace.ts:282–285,386–392,802–813` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/workspace.ts:504-505` clears the pending curation entry when the document is released, so a reopened document saves normally.
- Covering test: `packages/editor-model/test/document-history.test.ts:974` (*failed curation buffers release their guard on Revert, exact discard, or document release*) — 1 pass, 0 fail; whole file 61 pass, 0 fail (0.65 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4410 closed as completed the same day. No product code change was required.
