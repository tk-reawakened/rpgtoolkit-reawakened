---
id: 152
type: bug
title: "Use VS Code native tab navigation when returning from curation artwork proof"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4512"
tracker_status: done
status: done
hitl: false
risk: low
---

# Use VS Code native tab navigation when returning from curation artwork proof

## Description

The packaged proof attempted to use a browser-only Return to board button. VS Code provides native editor tabs instead.

## Acceptance Criteria

- Return through the existing native Quick Open navigation, without injecting controls or changing application state.
- Retain exact board pixel and unchanged-board-byte assertions; complete the real packaged journey.

## Evidence

bg_1080 timed out on the absent Return to board button. Only host-web provides the shared shell callback. The corrected native navigation and board assertions passed in bg_1087 before a separate checkpoint observation failure.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4512
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed in code on `origin/main` at `f15c43b8f` by PR #4473's proof corrections (`cef66a19f` onward). The packaged lane that runs this proof is not CI-executed; its lane gap is tracked in #4915.

- The packaged proof no longer clicks the browser-host-only "Return to board" control; `tools/editor-vscode-test/curation-proof.ts` contains no such command (only `web-proof.ts`/`creator-acceptance-proof.ts` use it for their own web journeys).
- Return uses the existing native Quick Open helper: `:297` (`const returnedBoard = await openBoard();`, which calls `openNativeQuickOpenFile` at `:146-160`), then keeps the exact board pixel (`:300`, `[31, 177, 83, 255]`) and unchanged-board-byte assertion (`:301`).
- Not CI-gated: no workflow sets `TKR_VSCODE_CURATION_PROOF` — see #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4512 closed as completed the same day. No product code change was required.
