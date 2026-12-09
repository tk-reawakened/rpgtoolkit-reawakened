---
id: 163
type: bug
title: "Observe legacy curation bytes after refused overflow"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4523"
tracker_status: done
status: done
hitl: false
risk: low
---

# Observe legacy curation bytes after refused overflow

## Description

The boundary test observes frozen tileCount/changed snapshots, so a mutation that pushes a tile before returning overflow refusal stays green. Evidence: tileset-curation-legacy.test.ts:191-204 and the negative ledger. Compare serialized draft bytes before/after refusal and prove a partial mutation is detected, keeping the case below one second.

## Acceptance Criteria

- The named consumer-visible outcome is asserted against realistic input or serialized output, not an unrelated immutable snapshot.
- A targeted behavior-breaking mutation fails the intended assertion; the restored focused test passes in under one second.
- Redundant internal refusal paths are not misreported as missing consumer protection.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4523
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Serialized draft bytes are compared across a refused overflow: `packages/editor-model/test/tileset-curation-legacy.test.ts:194` ("zero, exact 32767 and overflow boundaries do not partially alter drafts") asserts `full.tileCount == 32_767`, `full.changed == false`, and `deepEqual(output(full), fullBytes)` after the refusal.
- `node --test packages/editor-model/test/tileset-curation-legacy.test.ts`: 14 pass, 0 fail (304 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4523 closed as completed the same day. No product code change was required.
