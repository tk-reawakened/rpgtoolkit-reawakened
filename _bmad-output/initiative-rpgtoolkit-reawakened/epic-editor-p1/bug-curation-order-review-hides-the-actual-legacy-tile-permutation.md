---
id: 60
type: bug
title: "Curation order review hides the actual legacy tile permutation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4419"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curation order review hides the actual legacy tile permutation

## Description

Before and After both enumerate destination slot numbers, so moving tiles can show 1→2→3 on both sides rather than their former identities.

## Acceptance Criteria

For a distinct three-tile permutation, show each former tile’s new slot and independently identify new or edited pixels.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4419
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R17 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts, legacy review order labels` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation-legacy.ts:83` derives legacy order labels from exact draft provenance, so a reviewed permutation shows the actual tile origins rather than pixel-equal matches.
- Covering test: `packages/editor-model/test/tileset-curation.test.ts:255` (*legacy reviews follow actual draft identities through delete, move, identical donor copy and dedupe history*) — 1 pass, 0 fail; whole file 58 pass, 0 fail (1.37 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4419 closed as completed the same day. No product code change was required.
