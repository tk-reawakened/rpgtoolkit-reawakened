---
id: 158
type: bug
title: "Exercise comment commas before native flow-sequence separators"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4518"
tracker_status: done
status: done
hitl: false
risk: low
---

# Exercise comment commas before native flow-sequence separators

## Description

All three first/middle/last retirement tests remain green when flowComma stops skipping comments. Their current comment commas occur after the syntactic separator, outside the scan interval that needs protection. Evidence: /tmp/tkr-1730-native-negative-evidence.json, isolated d8d6f3e204 negative controls; packages/native-data/test/tileset-edit.test.ts:211-237 and src/tileset-edit.ts:113-120. Put comma-bearing comments before the separator in each case, retain surrounding-source assertions, and prove disabling comment skipping makes each case fail.

## Acceptance Criteria

- First, middle and last retirement fixtures include a comment comma before the syntactic separator.
- Disabling comment skipping fails each intended source-preservation assertion; restored tests pass.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4518
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Comment commas sit before the separator in the first/middle/last fixtures: `packages/native-data/test/tileset-edit.test.ts:226` ("retiring the <position> flow member preserves adjacent comments"), where `beforeComma` is emitted ahead of the syntactic comma (`:238-244`).
- `node --test packages/native-data/test/tileset-edit.test.ts`: 14 pass, 0 fail (1119 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4518 closed as completed the same day. No product code change was required.
