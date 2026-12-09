---
id: 68
type: bug
title: "Curation resolves native identities using legacy Tiles paths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4427"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Curation resolves native identities using legacy Tiles paths

## Description

Native references such as Art/grass.tkrtle are incorrectly expanded under Tiles or the owner folder instead of using workspace-root-relative document identities.

## Acceptance Criteria

Accept valid root and explicitly prefixed nested-game identities; refuse incorrectly unprefixed nested references without guessing.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4427
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R25 is within its existing acceptance scope.
- Review evidence: `tileset-curation-impact.ts:32–37` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Native identities are derived from `documentId` and no longer depend on the legacy `Tiles` root: `packages/editor-model/src/tileset-curation-impact.ts:34-36` (`nativeReferencePath`/`nativeReferenceFold` ignore the project layout).
- Covering tests: `packages/editor-model/test/tileset-curation-impact.test.ts:94` — "reports native scene legacy boundary use and non-Tiles native identity"; `:114` — "does not qualify an unprefixed native identity into the nested owning game". Whole file 9 pass, 0 fail (672.9 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4427 closed as completed the same day. No product code change was required.
