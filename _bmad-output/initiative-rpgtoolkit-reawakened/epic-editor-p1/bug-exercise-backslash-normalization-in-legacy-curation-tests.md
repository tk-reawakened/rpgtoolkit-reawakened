---
id: 160
type: bug
title: "Exercise backslash normalization in legacy curation tests"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4520"
tracker_status: in-progress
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
