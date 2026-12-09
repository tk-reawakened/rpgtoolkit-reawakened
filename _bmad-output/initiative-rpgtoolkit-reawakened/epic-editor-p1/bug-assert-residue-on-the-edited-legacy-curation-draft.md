---
id: 162
type: bug
title: "Assert residue on the edited legacy curation draft"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4522"
tracker_status: done
status: done
hitl: false
risk: low
---

# Assert residue on the edited legacy curation draft

## Description

The insertion/move/dedupe case checks residue on the untouched target, so dropping edited-draft residue does not fail this assertion. Another test covers residue, but this assertion is inert for its claimed operation. Evidence: tileset-curation-legacy.test.ts:103-119 and the negative ledger. Assert the published edited result preserves residue and prove dropping it fails that assertion.

## Acceptance Criteria

- The named consumer-visible outcome is asserted against realistic input or serialized output, not an unrelated immutable snapshot.
- A targeted behavior-breaking mutation fails the intended assertion; the restored focused test passes in under one second.
- Redundant internal refusal paths are not misreported as missing consumer protection.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4522
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Residue is asserted on the edited draft produced by insert: `packages/editor-model/test/tileset-curation-legacy.test.ts:101` ("insert, forward/backward final-position moves, delete and first-survivor dedupe use independent slot expectations") ends with `deepEqual([...model(output(inserted.value)).residue], [9, 8])`, where `inserted.value` is the published edited draft.
- `node --test packages/editor-model/test/tileset-curation-legacy.test.ts`: 14 pass, 0 fail (304 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4522 closed as completed the same day. No product code change was required.
