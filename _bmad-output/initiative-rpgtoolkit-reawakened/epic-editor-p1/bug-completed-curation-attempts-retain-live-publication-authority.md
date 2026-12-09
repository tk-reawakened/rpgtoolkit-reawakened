---
id: 58
type: bug
title: "Completed curation attempts retain live publication authority"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4417"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Completed curation attempts retain live publication authority

## Description

curationSessions retains authority closures and captured project bytes after success, failure, and deletion. Recovery already requires fresh authority.

## Acceptance Criteria

Consume/release authority at attempt completion and deletion; stale publication cannot replay and fresh recovery still works.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4417
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R14 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:1152–1162` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/checkpoint-groups.ts:1288` deletes the live curation session in the publication `finally`, and `:1463` clears it on group deletion, retiring publication authority.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:163` (*curation protection survives group deletion and capture refuses over-cap or stale inputs*) — 1 pass, 0 fail; whole file 57 pass, 0 fail (0.54 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4417 closed as completed the same day. No product code change was required.
