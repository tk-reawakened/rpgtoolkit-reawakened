---
id: 49
type: bug
title: "Ordinary history restore can overwrite edits accepted during settlement"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4408"
tracker_status: done
status: done
hitl: false
risk: high
---

# Ordinary history restore can overwrite edits accepted during settlement

## Description

The unconditional serialized-byte comparison with the confirmed expected version was removed. Ordinary restore can overwrite a newly settled user edit.

## Acceptance Criteria

Introduce an edit during final settlement and prove restore refuses without changing or saving it.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4408
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R05 is within its existing acceptance scope.
- Review evidence: `workspace.ts:479–490` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

- Delivery: `feat/1730-tileset-curation-implementation`, merged [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `8cc11e8e1` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- An open-document restore settles first, then compares the settled buffer with the bytes the creator confirmed; a mismatch refuses without writing or saving: `packages/editor-model/src/workspace.ts:602`. A closed-file restore rechecks the disk before writing: `workspace.ts:762`.
- Regression test: `packages/editor-model/test/document-history.test.ts:939` — *ordinary timeline restore refuses an edit accepted during its final host settlement*. It gates the final host settlement, accepts an edit, and asserts the report is `failed`, the message matches `/changed after the restore started/`, the edit is preserved and the disk file is unchanged.
- Negative control: *restoring into an open document is one accepted edit…* passes in 24.2 ms; a restore whose expected bytes still match succeeds.
- Perturbation: disabling the `workspace.ts:602` comparison makes the regression test fail (`restored` vs `failed`, 31.1 ms). Restored, it passes in 28.8 ms.
- Focused run: `node --test --test-name-pattern "ordinary timeline restore refuses" packages/editor-model/test/document-history.test.ts` -> 1 pass, 0 fail (0.61 s wall). `pnpm typecheck` and `pnpm lint` pass on this docs-only change.
- Refusal rule recorded in [the curation spec](../../../docs/spec/editor/tileset-curation.md#confirmation-failure-and-recovery).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `8cc11e8e1` (2026-12-09) and issue #4408 closed as completed the same day. No product code change was required; this change binds the existing regression test and records the refusal rule in the spec.
