---
id: 74
type: bug
title: "Native curation can publish against unrelated unsaved graph changes"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4433"
tracker_status: done
status: done
hitl: false
risk: high
---

# Native curation can publish against unrelated unsaved graph changes

## Description

Proposal validation consumes authoritative unsaved native palettes/tiles/artwork even when those documents are not publication targets. An unsaved palette can also hide its still-saved generated-output claim.

## Acceptance Criteria

Require affected native graph inputs to be saved/closed and retain both saved and unsaved output claims before allowing legacy edits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4433
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R32 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts, native proposal review and generated-output claim scan` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Unsaved native sources are collected by `nativeSavedRefusals` (`packages/editor-model/src/tileset-curation.ts:171-172`) and publication is refused while they exist (`:317-318`), so an unrelated unsaved graph change cannot be published against.
- Covering tests: `packages/editor-model/test/tileset-curation.test.ts:1060` — "native curation refuses unsaved source changes outside its publication targets"; `:1072` — "an unsaved palette cannot hide its persisted generated-output claim". `node --test packages/editor-model/test/tileset-curation.test.ts` -> 58 pass, 0 fail (2076.8 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4433 closed as completed the same day. No product code change was required.
