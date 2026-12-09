---
id: 47
type: bug
title: "Protected timeline curation can be reviewed but not confirmed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4406"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Protected timeline curation can be reviewed but not confirmed

## Description

The timeline review does not retain its source entry ID. Non-initial checkpoint preparation rejects its null restores link.

## Acceptance Criteria

Review and confirm a protected timeline version through the real session, retaining the selected entry ID.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4406
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R03 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:399–405` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation.ts:547-560` resolves a timeline/checkpoint restore source and refuses generic replay of a schema-4 curation checkpoint, so a protected timeline entry is confirmed through its owner.
- Covering test: `packages/editor-model/test/document-history.test.ts:1968` (*a protected timeline entry is reviewed through its owner and records the selected restore source*) — 1 pass, 0 fail; whole file 61 pass, 0 fail (0.65 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4406 closed as completed the same day. No product code change was required.
