---
title: 'Reduce repeated engine setup in the web-runner stock-menu input proof'
type: 'refactor'
ticket: '41'
created: '2026-12-14'
status: 'built'
baseline_revision: '4cc7a2a40ddcf03d6de77ec0840dd29661131f39'
route: 'oneshot'
route_source: 'auto'
risk: 'low'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The web-runner input proof rebuilds identical immutable game fixtures on each fresh engine boot. The CI duration row for the stock-menu proof is above the ordinary-test target.

**Approach:** Reuse immutable fixture setup while keeping each engine and its runtime state fresh. Preserve the shipped bindings and open, navigate, confirm, and cancel assertions, then remeasure the targeted duration row without treating a local measurement as CI evidence.

</frozen-after-approval>

## Implementation Notes

This is a small, low-risk test-only optimization confined to one proof and its duration evidence; a oneshot plan is sufficient. Local baseline at 4cc7a2a40: the targeted file passed 3/3 in 713 ms (menu case 248 ms); the tracked shard row is 1361 ms and the issue cites a separate 1202 ms CI observation.
- Reused serialized main-file variants, board/character bytes, asset index, menu binding and startup script at module scope; each boot still creates its own file map and engine. Core asset consumption copies bytes before caching (`consumeAsset`), so sharing the read-only fixture bytes does not couple engine state.
- Two final branch-local targeted runs passed 3/3 in 620.7 ms and 799.9 ms (stock-menu cases 257.5 ms and 278.9 ms). Local timing varies materially, so these are not a speedup claim; the duration exception records them with their platform caveat, and the CI-only shard row and 1900 ms budget remain unchanged pending comparable CI data. Keep those contexts distinct.
## Review Triage Log

- low — patched: the exception row's line anchor was stale after the test declaration moved from line 124 to line 154, leaving the duration issue unlogged. Switched to the unique `file#test name` locator; verified `check-exceptions.test.mjs` passes 12/12.