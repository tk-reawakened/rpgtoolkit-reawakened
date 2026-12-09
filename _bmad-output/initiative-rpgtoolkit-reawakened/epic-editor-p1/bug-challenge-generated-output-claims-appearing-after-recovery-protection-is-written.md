---
id: 178
type: bug
title: "Challenge generated output claims appearing after recovery protection is written"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4538"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Challenge generated output claims appearing after recovery protection is written

## Description

The marker test changes claims before Confirm; the existing afterProtection case revokes a receiver but does not exercise late generated ownership.

## Acceptance Criteria

- Insert a pending output claim in afterProtection and prove target bytes and write receipt remain unchanged. A prepare-only output check must fail.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4538
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-model/test/tileset-curation.test.ts:553–575`.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `packages/editor-model/test/tileset-curation.test.ts:524` seeds a PENDING generated-output claim inside `afterProtection` (after the protection write), then asserts confirmation fails with `/unresolved generated-output claim/`, `needsRecovery` is true, the target bytes are unchanged, and the target receipt is `writeReceipt: false` with `status: "failed"`. A prepare-only output check cannot pass this.
- `node --test packages/editor-model/test/tileset-curation.test.ts packages/editor-model/test/document-history.test.ts` -> 119 pass, 0 fail (1478 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4538 closed as completed. No product code change was required.
