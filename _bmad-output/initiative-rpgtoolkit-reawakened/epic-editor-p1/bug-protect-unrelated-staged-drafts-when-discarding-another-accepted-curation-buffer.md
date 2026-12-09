---
id: 183
type: bug
title: "Protect unrelated staged drafts when discarding another accepted curation buffer"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4547"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Protect unrelated staged drafts when discarding another accepted curation buffer

## Description and acceptance

A game-wide accepted buffer discard clears unrelated staged panes and Undo with no warning. Refuse before discard when unrelated draft exists, or preserve it; prove no data loss.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4547
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/src/tileset-curation.ts:731–747`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `packages/editor-model/test/tileset-curation.test.ts:91` ("accepted buffer discard refuses unrelated staged work and preserves its Undo and pending receipt") stages work in another pane, attempts the discard, and asserts refusal with `/later staged changes/` before any unrelated draft is cleared.
- Guard: `packages/editor-model/src/tileset-curation.ts:822`.
- Same run: 119 pass, 0 fail (1478 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4547 closed as completed. No product code change was required.
