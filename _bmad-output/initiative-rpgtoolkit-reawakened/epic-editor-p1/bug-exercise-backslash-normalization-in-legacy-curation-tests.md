---
id: 160
type: bug
title: "Exercise backslash normalization in legacy curation tests"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4520"
tracker_status: done
status: done
hitl: false
risk: low
---

# Exercise backslash normalization in legacy curation tests

## Description

The wildcard test claims normalized reference handling, but removing backslash-to-slash normalization stays green because no input contains a backslash. Evidence: packages/editor-model/test/tileset-curation-legacy.test.ts:79-85 and /tmp/tkr-1730-legacy-negative-evidence.json. Add real backslash input and prove removing normalization fails the expected returned path/order.

## Acceptance Criteria

- The named consumer-visible outcome is asserted against realistic input or serialized output, not an unrelated immutable snapshot.
- A targeted behavior-breaking mutation fails the intended assertion; the restored focused test passes in under one second.
- Redundant internal refusal paths are not misreported as missing consumer protection.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4520
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- Real backslash inputs drive wildcard matching and normalize to forward slashes: `packages/editor-model/test/tileset-curation-legacy.test.ts:79` ("wildcard matching is ASCII-insensitive and returns normalized code-unit path order"), covering both reference (`Tiles\sub\X.gph`) and pattern (`tiles\*.gph`) backslash forms at `:83-84`.
- `node --test packages/editor-model/test/tileset-curation-legacy.test.ts`: 14 pass, 0 fail (304 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4520 closed as completed the same day. No product code change was required.
