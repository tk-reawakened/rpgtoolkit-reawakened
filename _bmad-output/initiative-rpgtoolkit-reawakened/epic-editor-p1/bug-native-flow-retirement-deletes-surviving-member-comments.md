---
id: 101
type: bug
title: "Native flow retirement deletes surviving member comments"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4460"
tracker_status: done
status: done
hitl: false
risk: high
---

# Native flow retirement deletes surviving member comments

## Description

When the copied tile is the first item of a multiline flow palette, retirement deletes everything from its opening `{` to the next item's opening `{`. For `[{tile: copy},` followed on the next line by `# Keep this note about base` and then `{tile: base}]`, the inverse silently deletes the comment about the surviving base member. Remove the retired record and necessary comma without deleting standalone comments that precede surviving records.

## Acceptance Criteria

Retire only the selected mapping and separator while preserving comments associated with surviving first, middle and last flow members.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4460
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/native-data/src/tileset-edit.ts:98-104` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- Member reordering splices exact source spans and re-emits inter-record text and terminators: `packages/native-data/src/tileset-edit.ts:84-104`.
- Covering test: `packages/native-data/test/tileset-edit.test.ts:100` — "retiring a flow cel keeps the comment between it and the surviving tile slot". `node --test packages/native-data/test/tileset-edit.test.ts` -> 13 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4460 closed as completed the same day. No product code change was required.
