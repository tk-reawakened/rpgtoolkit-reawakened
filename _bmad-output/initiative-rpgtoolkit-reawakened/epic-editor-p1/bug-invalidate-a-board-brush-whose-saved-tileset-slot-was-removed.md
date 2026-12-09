---
id: 134
type: bug
title: "Invalidate a board brush whose saved tileset slot was removed"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4494"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Invalidate a board brush whose saved tileset slot was removed

## Description

After shrinking a set, the gallery refresh retains a removed last-slot reference and the board still offers to paint it.

## Acceptance Criteria

Verify: Clear removed numeric selections, refresh surviving selection metadata, preserve existing placed cells and unrelated selections.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S8: `packages/editor-ui/src/tileset-browser.tsx:304–307`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4494
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

- Evidence: PR #4920 adds `packages/editor-ui/test/tileset-browser-invalidation.test.ts`. Shrinks a three-slot set through the real curation session (delete last slot → review → confirm), reloads the real tileset browser, and asserts the removed last-slot brush is cleared, surviving slots are listed, a surviving brush's `autotileTileCount` becomes 2, and the placed board cell and board bytes are unchanged.
- Negative control: restoring the pre-fix overflow branch (selection kept) fails `✖ AssertionError: the removed last-slot brush is no longer offered`. Restored: passes in 99.1 ms.
- Gates: `pnpm typecheck` pass, `pnpm lint` pass, `node --test` on the touched file 2/2 pass.
## Merge record

- Fixed by PR #4473, commit `d543fb529`.
- Regression proof: PR #4920 (does not change product code).
