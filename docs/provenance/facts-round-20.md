<!-- Clean-room extraction round 20 (ADR 0006): reviewed, sanitized source-derived facts, not rulings. Specification changes follow separately (G7). -->

- **Source consulted:** read-only static inspection of the public `chrisbmatthews/rpgtoolkit` repository at `2f986f3eeb39cc49eda2cde36ccbb443e4db7aa8` and `9191b9191c9bda0998c6faae16929b3331ed2ead`; the inspected editor source was byte-identical at both pins.
- **Question:** [questions-round-20.md](questions-round-20.md), Q1, owner-approved follow-up concerning only the existing `.tst` backing column.
- **Extractor:** disposable subagent `iso-margin-extractor`.
- **Review:** `iso-clean-room-reviewer t2` returned EDIT NEEDED on the original extraction and approved the sanitized copy for integration. This file contains only that approved sanitized copy; no extractor transcript or unreviewed staging was consulted.
- **Evidence limits:** static source-derived facts, not runtime-verified; no legacy executable was run. Canceled, invalid, or failed opens were not assessed.

# Clean-room extraction, round 20 — existing `.tst` backing column

## Q1 — Backing-column values when opening an existing tile

**D1. Newly initialized editor:** The backing column immediately to the right of the 32×32 stored image lies outside that image. When an existing tile is opened in a newly initialized 2D editor, the column is transparent in every row (legacy value `-1`). This is the same for indexed-color and true-color tiles.

**D2. Opening another tile in the same editor:** The backing column is unchanged. Values already present there, whether transparent or opaque, remain. A newly initialized editor has no prior column values to carry over.

