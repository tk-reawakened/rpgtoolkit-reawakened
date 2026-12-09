---
id: 99
type: bug
title: "Generated animations incorrectly prevent their own inverse recovery"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4458"
tracker_status: done
status: done
hitl: false
risk: high
---

# Generated animations incorrectly prevent their own inverse recovery

## Description

The impact scan reads every `.tan` as a legacy consumer, even a planner-owned TAN it just identified. Copy an animated tile with two cels into a palette already used by a scene, rebuild that scene without placing the copy, then review the inverse. The builder emits a TAN for every animated member of that palette; its own frame references are counted as consumers of the slots the inverse would retire, so the unused copy cannot be reversed. Resolve generated provenance and treat this TAN as derived output; still require retention if a real board, scene or animation references it.

## Acceptance Criteria

Treat planner-owned TAN files as derived outputs, but retain allocations when real board, scene or authored animation consumers use them.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4458
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation-impact.ts:397-400` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Animation provenance separates generated TAN paths from real/inventoried consumers: `packages/editor-model/src/tileset-curation-impact.ts:334-357`.
- Covering test: `packages/editor-model/test/tileset-curation-recovery.test.ts:496` — "nested generated TAN is derived output but real TAN and still-slot consumers retain the native bundle". `node --test packages/editor-model/test/tileset-curation-recovery.test.ts` -> 24 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4458 closed as completed the same day. No product code change was required.
