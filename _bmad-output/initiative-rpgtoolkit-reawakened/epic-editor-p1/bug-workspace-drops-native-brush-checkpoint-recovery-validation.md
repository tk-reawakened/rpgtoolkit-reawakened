---
id: 52
type: bug
title: "Workspace drops native brush checkpoint recovery validation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4411"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Workspace drops native brush checkpoint recovery validation

## Description

The curation environment change stops forwarding revalidateCheckpointCreation supplied by the host. Policy-bound native brush Retry loses its validator.

## Acceptance Criteria

Retry a policy-bound creation through the real workspace and observe the supplied validator and safe write.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4411
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R08 is within its existing acceptance scope.
- Review evidence: `workspace.ts:605–609` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
- Delivery: merged [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

The guard is `packages/editor-model/src/workspace.ts:827`: `createDocumentWorkspace` forwards `options.revalidateCheckpointCreation` into the checkpoint groups' `revalidateCreation` environment slot.

- `packages/editor-model/test/checkpoint-groups.test.ts` — *the workspace forwards native brush revalidation into checkpoint recovery*: drive a real `createDocumentWorkspace` with a policy-bound creation that fails its first write, retry with the supplied validator refusing (asserting the policy and target paths it received, the refusal message, and no write), then retry again with it accepting and assert the file is written.
- The test passes in 16 ms (whole file: 58 pass, 0 fail, 0.53 s).
- Negative control: deleting the forwarding line from `workspace.ts` fails the test with the retry reporting `The native region brush recovery validator is unavailable; no files were written.` instead of the expected refusal (57 pass, 1 fail). Restoring the line passes again.
- Issue #4411 closed as completed on 2026-12-09.

## Merge record

Guard merged by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); the missing workspace-level regression proof was added on 2026-12-09.
