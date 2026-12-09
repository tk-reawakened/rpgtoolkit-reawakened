---
id: 139
type: bug
title: "Recover the newly failed TST checkpoint in the packaged proof"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4499"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Recover the newly failed TST checkpoint in the packaged proof

## Description

Selecting the last newest-first recovery card chooses the older partial-export group; both contain the TST path, so the proof checks the wrong recovery.

## Acceptance Criteria

Verify: Select the newly captured group by identity, require fresh index consent and verify the new restores link and original owner.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A1: `tools/editor-vscode-test/curation-proof.ts:305–314`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4499
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed in code on `origin/main` at `f15c43b8f` by commits `b7205dcf3` and `fb6531248` carried in PR #4473. The packaged lane that runs this proof is not CI-executed; its lane gap is tracked in #4915.

- The newly failed TST group is selected by identity, not by card order: `tools/editor-vscode-test/curation-proof.ts:770-777` refreshes recovery and filters `article` by `` `${CURATION_A}: failed` `` with `toHaveCount(1)`.
- Fresh index consent is required: `:779-786` asserts exactly one "existing numeric references…" consent and checks it.
- The new restores link and original owner are verified: `:787-792` finds the group whose `restores` equals `failedTstCheckpoint.id` and asserts its `curationOwner` equals the failed checkpoint's owner; recovered pixels match the attempted bytes at `:793-796`.
- Not CI-gated: no workflow sets `TKR_VSCODE_CURATION_PROOF` (only `tools/editor-vscode-test/run.mjs:138` reads it) — see #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4499 closed as completed the same day. No product code change was required.
