---
id: 43
type: bug
title: "Preserve completed curation prerequisites during recovery"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4402"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Preserve completed curation prerequisites during recovery

## Description

Remaining recovery duplicates completed copy targets and attempts to rewrite them instead of verifying their persisted receipt before publishing dependent palettes.

## Acceptance Criteria

After a successful native copy and failed palette write, fresh linked recovery completes while writes to the copied file are refused. Each prerequisite appears once and retains its dependency edge. An accepted-but-unsaved buffer still follows normal Save rather than being treated as persisted.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4402
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction is within its existing acceptance scope.
- `packages/editor-model/test/tileset-curation.test.ts`: copied-file write refusal during remaining recovery.
- `packages/editor-model/test/document-history.test.ts`: failed accepted Save, newer edits, and fresh review.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation-recovery.ts:259-284` verifies a completed copy's persisted receipt and dependency before publishing dependent palettes instead of rewriting it.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:229` (*remaining recovery stages a matching unreceipted palette receipt before its dependent deletion*) — 1 pass, 0 fail; whole file 24 pass, 0 fail (0.49 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4402 closed as completed the same day. No product code change was required.
