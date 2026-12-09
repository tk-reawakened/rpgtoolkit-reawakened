---
id: 56
type: bug
title: "Failed checkpoint capture can leave orphaned curation protection"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4415"
tracker_status: done
status: done
hitl: false
risk: high
---

# Failed checkpoint capture can leave orphaned curation protection

## Description

The durable protection marker is written before the group manifest. A failed manifest leaves ordinary History pointing to a group that never existed.

## Acceptance Criteria

Refuse manifest and marker writes independently; no target write may occur and no marker may point to an absent manifest.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4415
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R12 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:679–680` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/checkpoint-groups.ts:1269-1275` writes the structural-protection record only after the checkpoint capture succeeds, with the record validated at `:363-384`.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:521` (*failed curation manifest capture never publishes structural protection*) — 1 pass, 0 fail; whole file 57 pass, 0 fail (0.54 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4415 closed as completed the same day. No product code change was required.
