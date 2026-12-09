---
id: 164
type: bug
title: "Allow fresh review of recovered curation buffers with revoked authority"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4524"
tracker_status: done
status: done
hitl: false
risk: high
---

# Allow fresh review of recovered curation buffers with revoked authority

## Description

After hot exit with newer edits, edit→Undo, or changed disk, ordinary Save and stale Discard correctly refuse, but fresh curation review also refuses the retained dirty buffer. Only closing with Don’t save escapes. Source trace: tileset-curation-project.ts savedRefusal:190-208, tileset-curation.ts pendingAllowed:128, workspace.ts discardCurationPending. This violates docs/spec/editor/tileset-curation.md:82. Permit explicit fresh review of the current pinned buffer in its owning game, preserving current content and requiring conflict resolution. Do not restore stale Save/discard authority. Prove successful fresh recovery plus refusal of edits arriving after the new review.

## Acceptance Criteria

- A recovered buffer with revoked old authority can enter explicit fresh review and publish its reviewed current content without discarding newer edits.
- Stale ordinary Save and old Discard still refuse; changed disk requires explicit conflict resolution.
- An edit after the fresh review invalidates publication, retaining buffer and disk.
- Restoring the old eligibility rule fails the recovery test; restored focused tests pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4524
- [Curation recovery contract](../../../docs/spec/editor/tileset-curation.md#confirmation-failure-and-recovery)
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Fresh review of an accepted-then-failed buffer is proven end to end: `packages/editor-model/test/document-history.test.ts:372` ("accepted curation save failure blocks ordinary saves, preserves newer edits, and allows an exact fresh review").
- `node --test packages/editor-model/test/document-history.test.ts`: 61 pass, 0 fail (646 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4524 closed as completed the same day. No product code change was required.
