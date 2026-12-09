---
id: 153
type: bug
title: "Canonicalize nested native curation generated-output paths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4513"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Canonicalize nested native curation generated-output paths

## Description

Native curation constructs filesystem paths from linkFor legacy references without replacing backslashes. A valid Tiles/forest/ground.tst binding becomes Tiles/forest\ground.tst and is refused by the output inspector although the scene builder accepts it. Evidence: d8d6f3e204, packages/editor-model/src/tileset-curation-native.ts:220-226; independent blind review. Prove nested still and animated output bindings, including canonical TAN paths.

## Acceptance Criteria

- Nested still and animated native outputs use canonical slash-separated filesystem paths.
- Curation and the existing scene builder agree on TST and TAN destinations.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4513
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commit `cef66a19f` (*fix(editor): close curation review and host recovery gaps*), carried in PR #4473.

- Legacy `linkFor` references are canonicalized before filesystem use: `packages/editor-model/src/tileset-curation-native.ts:222` (`link.reference.replaceAll("\\", "/")`), so `Tiles/forest/ground.tst` cannot become `Tiles/forest\ground.tst`.
- Covering test: `packages/editor-model/test/tileset-curation-native.test.ts:324-343` ("nested native outputs use canonical slash paths for still and animated members") asserts the checked output is `Tiles/forest/ground.tst`, includes a `Tiles/forest/ground.tile-<hash>.tan`, and contains no `\` or `//` path. `node --test packages/editor-model/test/tileset-curation-native.test.ts` -> 8 pass, 0 fail (466.3 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4513 closed as completed the same day. No product code change was required.
