---
id: 186
type: bug
title: "Exercise authoritative-text refusal after a fresh curation capture"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4550"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Exercise authoritative-text refusal after a fresh curation capture

## Description and acceptance

Existing test hits capture invalidation and accepts generic changed error instead of authoritative text refusal. Fresh open with authoritative text before capture must assert the actual refusal.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4550
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Independent review of PR #4473 at `1bf51670e8`, `packages/editor-model/test/tileset-curation.test.ts:371–383`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through the Project and this ticket.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering tests: `packages/editor-model/test/tileset-curation.test.ts:498` ("fresh capture refuses external authority at the eligibility boundary") and `:512` ("a fresh curator refuses an authoritative host text buffer before opening the tileset") open with authoritative external text and assert the actual refusal `/Close the host text editor/`, not a generic changed error.
- Same run: 119 pass, 0 fail (1478 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4550 closed as completed. No product code change was required.
