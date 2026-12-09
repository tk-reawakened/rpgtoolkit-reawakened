---
id: 172
type: bug
title: "Ignore curator replies after their receiving port has been replaced"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4532"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Ignore curator replies after their receiving port has been replaced

## Description

The post-await receiver check was removed, allowing a superseded result or failure to overwrite replacement-pane state or close it.

## Acceptance Criteria

- Delay an already-produced reply, replace the port, deliver old success/error/closed results, and preserve the new surface. Denied local Cancel remains usable.
- Preserve the approved curation contract and verify the affected consumer after the final edit.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4532
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; review at `cef66a19f1`: `packages/editor-ui/src/tileset-curation-panel.tsx:184–193`.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `packages/editor-ui/test/tileset-curation-panel.test.ts:204` ("replaced receiving ports ignore already-produced obsolete replies") delays success, error and closed replies from the old port across every targeted action and asserts the replacement surface survives each.
- `node --test packages/editor-ui/test/tileset-curation-panel.test.ts`: 29 pass, 0 fail (1296 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4532 closed as completed the same day. No product code change was required.
