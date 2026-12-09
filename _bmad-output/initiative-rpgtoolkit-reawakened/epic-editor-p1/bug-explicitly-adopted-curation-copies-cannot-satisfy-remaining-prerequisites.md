---
id: 66
type: bug
title: "Explicitly adopted curation copies cannot satisfy remaining prerequisites"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4425"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Explicitly adopted curation copies cannot satisfy remaining prerequisites

## Description

Adoption of a byte-matching unreceipted copy records a notice but omits its unchanged prerequisite target, preventing the pending palette write.

## Acceptance Criteria

Adopt the exact existing copy, resume the palette without rewriting the copy, and never grant a creation receipt or deletion eligibility.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4425
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R23 is within its existing acceptance scope.
- Review evidence: `tileset-curation-recovery.ts:133–136,234–239` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- An explicitly adopted unreceipted file is treated as existing and satisfies remaining prerequisites: `packages/editor-model/src/tileset-curation-recovery.ts:133-136`; the remaining-mode proposal also keeps it as a known, completed prerequisite at `:234-239`.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:439` — "adopted unreceipted copies are unchanged prerequisites for a remaining palette proposal". `node --test packages/editor-model/test/tileset-curation-recovery.test.ts` -> 24 pass, 0 fail (771.4 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4425 closed as completed the same day. No product code change was required.
