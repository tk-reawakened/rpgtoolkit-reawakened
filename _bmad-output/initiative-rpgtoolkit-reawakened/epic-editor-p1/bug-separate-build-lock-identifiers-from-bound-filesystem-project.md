---
id: 156
type: bug
title: "Keep build-lock identifiers separate from bound filesystem project identity"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4516"
tracker_status: done
hitl: false
risk: medium
---

# Keep build-lock identifiers separate from bound filesystem project identity

## Description

Build output review forwards its optional lock key as a filesystem project ID to the new output inspector. The existing output-review fixture binds its filesystem to memory-project; listing the lock key fails before reporting actual conflicts. Evidence: d8d6f3e204, packages/editor-model/src/scene-build-ownership.ts:600-602 and test/terrain-scene-conflicts.test.ts:144-145; edge-case review. Preserve the bound listing used by build review while retaining explicit project-scoped inspection for curation; run affected build conflict and ownership callers.

## Acceptance Criteria

- Build review uses its bound filesystem listing rather than treating a lock key as a project ID.
- Existing destination-conflict review and explicit curation ownership inspection both pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4516
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

- Evidence: PR #4920 adds a case to `packages/editor-model/test/terrain-scene-conflicts.test.ts` using lock key `build-review-lock` with the workspace/fs bound to `output-review`/`memory-project`. Asserts the real `unowned` conflict is listed at the bound resolved path, output review authorizes it, and `write` reports `status: "written"`.
- Negative control: forwarding `options.projectId` to `inspectSceneBuildOutput` fails `✖ AssertionError: Cannot list project root: The document's project is unavailable.` Restored: passes in 1.4 ms.
- Gates: `pnpm typecheck` pass, `pnpm lint` pass, `node --test` on the touched file 5/5 pass.
## Merge record

- Fixed by PR #4473, commit `d543fb529`.
- Regression proof: PR #4920 (does not change product code).
