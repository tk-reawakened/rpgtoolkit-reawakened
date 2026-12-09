---
id: 88
type: bug
title: "The packaged bridge drops browser-context updates"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4447"
tracker_status: done
status: done
hitl: false
risk: high
---

# The packaged bridge drops browser-context updates

## Description

Changing the source, selected tile or scroll position in a packaged custom editor sends a `browser-context` message without a `requestId`. Removing its guard branch makes it fail the generic ID check before `handleEditorHostRequest` can update the canonical browser session. Open artwork from a board and return: the receiving editor can no longer recover the board's new browser selection from the host session.

## Acceptance Criteria

Accept ID-free browser-context updates through their validated branch and preserve source, selection and scroll across linked editor visits.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4447
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/document-bridge.ts:570-575` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada0` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- `browser-context` is accepted by the validator through its own `changes` branch, before the generic `requestId` requirement: `packages/host-vscode/src/document-bridge.ts:411-412`; the same guarded branch also serves the second bridge route at `:248-249`.
- The applied patch updates the canonical browser session, so source, selection and scroll survive the round trip.
- Covering test: `packages/host-vscode/test/board-import-scene.test.ts:253` — "the host bridge applies a safe autotile-mark session patch and rejects paths outside the project". `node --test packages/host-vscode/test/board-import-scene.test.ts` -> 9 pass, 0 fail (403.1 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `99a5aada0` (2026-12-09) and issue #4447 closed as completed the same day. No product code change was required.
