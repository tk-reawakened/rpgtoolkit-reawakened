<!-- Clean-room extraction round 19 (ADR 0006): owner-approved question list. Answers landed in facts-round-19.md. -->

# Clean-room extraction questions — permanent 2D-to-ISO conversion

**Status:** Owner-approved on 2026-12-01; the original extraction passed independent review, and the corrected coordinate was later reviewed source-free. Q4 now links the retained mask in the existing tile spec; this clarification requires exact-head review. The approved scope remains only the numbered questions below; do not broaden it.

**Scope:** The permanent T-36 conversion only. The owner has approved legacy-compatible paired-pixel averaging and requires the Reawakened compositor and preview projection to remain unchanged. Questions ask for observable pixel behavior, not implementation structure.

1. For each output pixel in the converted 64×32 diamond, which source pixel positions contribute to it? State the exact pair/grouping and traversal, including the top, bottom and side edges.
2. How are the contributing channel values converted to one integer output channel? State the arithmetic and exact rounding/tie rule.
3. How does conversion handle transparent source pixels when both contributors are transparent, when only one is transparent, and when neither is transparent? State the stored transparent color for transparent results.
4. Which exact output cells are populated at the 62-pixel-wide diamond edge? What happens to source pixels that do not contribute to a populated cell, and to positions outside the output diamond?

Round 7 Q11 concerns drawing square tiles on isometric boards, not this permanent editor conversion. The existing `.iso` format specification establishes the 62-pixel-wide diamond mask, but not permanent-conversion sampling or channel behavior. No behavior should be inferred from the renderer's nearest-neighbour projection or unrelated render fixtures.
