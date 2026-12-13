---
id: 214
type: bug
title: "Measure synchronous board artwork inventory scan cost"
parent: epic-editor-p1
after: [24]
refined: true
tracker_id: "#5086"
hitl: false
risk: low
severity: P3
---

# Measure synchronous board artwork inventory scan cost

## Description

Opening artwork from a board synchronously scans every board cell to count matching placements. The displayed locations are capped at 100, but the scan itself still visits the entire board. A review identified this as a P3 performance risk; the cost has not been measured, so no user-visible delay is claimed.

## Reproduction

1. Use a large board with multiple layers and many placed tile references.
2. Open artwork from a board placement so the known-use context is computed.
3. Measure the time and work needed to produce the context.

Actual: each contextual visit performs a synchronous full-board scan; elapsed cost is unmeasured. Expected: establish the cost on representative and largest-supported boards and determine whether it impairs editing.

## Cause Hypothesis

The board-local placement inventory traverses every layer, row, and column synchronously. Caching normalized results for repeated references reduces repeated path work but does not bound the number of cells visited.

## Acceptance Criteria

1. Measure representative and largest-supported-board work and elapsed time. Record the board dimensions, machine, cells visited, and result.
2. If the measured cost impairs editing, improve the implementation while preserving exact counts, row-major order, and explicit truncation; add a regression-sensitive test for the work reduction and unchanged results.
3. If the measured cost is acceptable, record the evidence and close without a code change. Do not add a wall-clock CI threshold; any CI budget must use deterministic work counts.

## References

- Parent story — #2323
- Follow-up issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5086
- Merged implementation — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/5084
