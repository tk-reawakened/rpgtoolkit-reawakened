---
id: 102
type: bug
title: "Remaining recovery can create a copy whose palette was refused"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4461"
tracker_status: done
status: done
hitl: false
risk: high
---

# Remaining recovery can create a copy whose palette was refused

## Description

Interrupt an initial copy before the first write, then make a valid edit to the destination palette. Review remaining can refuse the palette as intervening content but still propose creation of the absent `.tkrtle`: only forward dependency edges are checked, and the candidate graph permits unowned standalone tiles. Confirmation creates a copy that cannot appear in either palette, even though the review already knew the insertion could not run. Do not publish an uncreated copy independently of its refused destination membership.

## Acceptance Criteria

Withhold a still-absent native copy when its destination membership cannot be published, while retaining independently recoverable bundles.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4461
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation-recovery.ts:275-282` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- An unrecoverable destination palette refuses the absent native copy: `packages/editor-model/src/tileset-curation-recovery.ts:266`.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:647` — "remaining never creates an absent standalone copy when intervening palette edits refuse its membership". `node --test packages/editor-model/test/tileset-curation-recovery.test.ts` -> 24 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4461 closed as completed the same day. No product code change was required.
