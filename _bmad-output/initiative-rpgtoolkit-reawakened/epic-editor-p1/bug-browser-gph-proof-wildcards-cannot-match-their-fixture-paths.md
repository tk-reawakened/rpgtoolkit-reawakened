---
id: 83
type: bug
title: "Browser GPH proof wildcards cannot match their fixture paths"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4442"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Browser GPH proof wildcards cannot match their fixture paths

## Description

The 16- and 32-pixel proof enters `Game/Example/Tiles/...` into the wildcard field. The model strips the owning game's Tiles root before matching, so its inputs are `import-16-a.gph`, `import-16-b.gph`, and `import-32.gph`. Neither proof wildcard can match its fixture, and the browser journey stops before exercising GPH insertion. Pass relative patterns and retain full paths only for backing reads and preview labels.

## Acceptance Criteria

Use Tiles-relative wildcard inputs while retaining qualified backing-file checks and decoded pixel assertions.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4442
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/browser/tests/editor-tileset-curation.spec.ts:195-200` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808`, carried in PR #4473.

- The proof passes Tiles-relative wildcard patterns (`import-16-*.gph`, `import-32.gph`) and keeps qualified paths only for backing reads and preview labels: `tools/browser/tests/editor-tileset-curation.spec.ts:324,378`.
- CI lane: `browser (editor-web)` ran `pnpm browser:test` in run [48386186801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48386186801) at `8cc11e8e1`, success. Log line: check `tools/browser/tests/editor-tileset-curation.spec.ts:303` "browser host exports and imports GPH tilesets and converts isometric inserts" (47.9 s), which reaches and asserts both GPH previews. Proof files are byte-identical between `8cc11e8e1` and `2068fc808`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4442 closed as completed the same day. No product code change was required.
