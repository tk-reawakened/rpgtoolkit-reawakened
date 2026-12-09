---
id: 103
type: bug
title: "A late script-restore mismatch aborts unrelated safe files"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4462"
tracker_status: done
status: done
hitl: false
risk: high
---

# A late script-restore mismatch aborts unrelated safe files

## Description

If a file in a multi-file script restore changes after the per-file confirmation comparison but before `capture` reads it, this new unconditional throw aborts the entire restore with a curation error. The existing `isolateRefusals` branch immediately below is meant to mark that file failed and continue restoring the unchanged scripts. Restrict the curation-specific throw to curation groups and let other mismatches use their existing refusal path.

## Acceptance Criteria

Keep curation-specific exact-before enforcement from bypassing ordinary isolateRefusals; refuse the changed script and restore unchanged siblings.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4462
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/checkpoint-groups.ts:629-632` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Script restores isolate per-file refusals: `packages/editor-model/src/checkpoint-groups.ts:1370,1408-1411`.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:1080` — "script restore isolates a file changed between confirmation and capture". `node --test packages/editor-model/test/checkpoint-groups.test.ts` -> 57 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4462 closed as completed the same day. No product code change was required.
