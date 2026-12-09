---
id: 79
type: bug
title: "The curation ISO fixture declares the wrong pixel depth"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4438"
tracker_status: done
status: done
hitl: false
risk: medium
---

# The curation ISO fixture declares the wrong pixel depth

## Description

The fixture hand-authored detail150 as one byte per pixel while supplying3072 RGB bytes, so writeTileset refused it before either host journey could exercise the editor.

## Acceptance Criteria

The authored ISO fixture must use canonical detail150 metadata and generate a valid3072-byte RGB tile. Both host journeys must get past fixture setup.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4438
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/editor-vscode-test/curation-fixture.ts:32-34` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808`, carried in PR #4473.

- The ISO fixture is written with the isometric detail code (`150`, 32x32, 3 bytes per pixel) instead of the wrong depth: `tools/editor-vscode-test/curation-fixture.ts:108` (`saveSet(CURATION_ISO, 30, 150, ...)`).
- The browser proof reopens the converted ISO and asserts `detail.isometric === true` plus independent diamond pixels and transparency: `tools/browser/tests/editor-tileset-curation.spec.ts:430-437`.
- CI lane: `browser (editor-web)` ran `pnpm browser:test` in run [48386186801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48386186801) at `8cc11e8e1`, success. Log line: check `tools/browser/tests/editor-tileset-curation.spec.ts:303` "browser host exports and imports GPH tilesets and converts isometric inserts" (47.9 s). The proof files are byte-identical between `8cc11e8e1` and `2068fc808`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4438 closed as completed the same day. No product code change was required.
