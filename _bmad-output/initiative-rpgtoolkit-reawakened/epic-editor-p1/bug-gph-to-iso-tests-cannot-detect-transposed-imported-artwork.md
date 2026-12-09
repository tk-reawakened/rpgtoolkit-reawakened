---
id: 73
type: bug
title: "GPH-to-ISO tests cannot detect transposed imported artwork"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4432"
tracker_status: done
status: done
hitl: false
risk: medium
---

# GPH-to-ISO tests cannot detect transposed imported artwork

## Description

The GPH ISO fixture is entirely transparent and checks only count and byte length, so bypassing the row-major conversion is invisible. This is a static coverage gap, not an observed production pixel failure.

## Acceptance Criteria

Import asymmetric 16×16 GPH artwork and assert independently expected diamond positions and transparency; verify a transpose mutation fails.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4432
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R30 is within its existing acceptance scope.
- Review evidence: `test/tileset-curation-legacy.test.ts:236–242` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- The GPH-to-ISO fixture is now asymmetric 16x16 artwork and asserts independently expected diamond positions and transparency, so a transposed conversion fails: fixture and test at `packages/editor-model/test/tileset-curation-legacy.test.ts:292-310` (lower-left source quadrant lands on the diamond's left arm at `(16,16)`, upper-right on the right arm at `(48,16)`).
- Covering test: `packages/editor-model/test/tileset-curation-legacy.test.ts:292` — "16x16 GPH imports retain asymmetric diamond positions and transparency in ISO". `node --test packages/editor-model/test/tileset-curation-legacy.test.ts` -> 14 pass, 0 fail (496.5 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4432 closed as completed the same day. No product code change was required.
