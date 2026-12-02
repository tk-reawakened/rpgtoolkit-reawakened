<!-- Clean-room extraction round 19 (ADR 0006): reviewed source-derived facts, not rulings. Specification changes follow separately (G7). -->

- **Source consulted:** read-only static extraction from the public `chrisbmatthews/rpgtoolkit` upstream identified in the clean-room repository's fixture provenance and prior extraction log. The inspected tile-editor conversion, editor state/redraw, shared color arithmetic, and isometric tileset packing artifacts have identical blob IDs at shipped 3.1.0 revision `2f986f3eeb39cc49eda2cde36ccbb443e4db7aa8` (2007-09-28 20:35:41 UTC) and final repository revision `9191b9191c9bda0998c6faae16929b3331ed2ead` (commit date 2019-07-11 22:43:22 UTC; not a release date).
- **Questions:** [questions-round-19.md](questions-round-19.md), Q1 to Q4, owner-approved 2026-12-01.
- **Extractor:** disposable subagent `iso-clean-room-extractor`.
- **Review:** independent disposable subagent `iso-clean-room-reviewer`; PASS without edits on the original extraction. A later source-free review agent, `epic13-pixel-editor.IsoFactsEvidenceReview`, PASSed the corrected Q1/Q4 coordinate and the recorded open-state caveats at PR #3868 head `46ac3a968d97909e0d237163e4a6bee38c425691`. An independent review then found that the revised Q4 omitted the retained-mask definition; the existing clean-room spec link and formula are restored below. No source was reopened; the current Q4 addition requires exact-head review.
- **Limits:** no legacy program was run; local legacy and archive checkouts were unavailable (the exact paths returned ENOENT). These are source-derived static facts, not runtime-verified behavior. The existing inventory establishes the permanent editor operation; prior round 7 Q11 concerns drawing a square tile on an isometric board, not the permanent result. The clean-room tile format specification independently corroborates the packed diamond geometry and transparent RGB key. The extraction did not establish how opening a pre-existing `.tst` initializes the adjacent backing cell `(32,n−31)`.

# Clean-room extraction, round 19 — permanent 2D-to-ISO conversion

## Q1 — Contributing positions and traversal

Use zero-based source coordinates `(u,v)` from `(0,0)` at the upper left through `(31,31)` at the lower right. Output coordinates `(X,Y)` are zero-based in the 64×32 rectangle. A cell in the diamond (see Q4) can have an upper and a lower sample group, from source diagonals `u+v = 2Y` and `u+v = 2Y+1`, respectively. A diagonal numbered `n` has primary source positions `(u,n−u)` for `max(0,n−31) ≤ u ≤ min(31,n)`; diagonal 63 is empty. Within a diagonal, increasing `u` moves one cell right and one up in the source, and two columns right in the destination. Each primary has a horizontal companion one source pixel to its right, `(u+1,n−u)`, not the next primary along the diagonal. For the primary at `u`, let `P = 31 + 2u − n`. Its group at column `P` is the near sample, at `P+1` the far sample, and at `P+2` the endpoint **only for the last primary on that diagonal**. At any other `P+2`, that column belongs wholly to the next primary. A column not covered by a group's positions has no sample from that diagonal. Thus a destination cell depends on up to four nominal source pixels, not generally on just a pair. The upper/lower distinction matters even when one group is absent (see Q3).

For `u=31`, the nominal right companion is outside the 32×32 artwork: the editor actually reads the adjacent backing cell at `(32,n−31)`. New/reset square documents set that margin to transparent, as does switching from isometric back to square. If a margin cell holds a color, it participates exactly like any other companion. A guarantee that every possible prior document/edit history leaves the margin transparent was not established.

Boundary checks below give the primary position and group; the companion is as above. `—` means no group.

| Output `(X,Y)` | Upper | Lower |
|---|---|---|
| `(31,0)` | `(0,0)` near | `(0,1)` far |
| `(32,0)` | `(0,0)` far | `(1,0)` near |
| `(1,15)` | `(0,30)` near | `(0,31)` far |
| `(62,15)` | `(30,0)` far | `(31,0)` near |
| `(1,16)` | `(1,31)` near | — |
| `(62,16)` | `(31,1)` far | `(31,2)` endpoint |
| `(31,31)` | `(31,31)` near | — |
| `(32,31)` | `(31,31)` far | — |

The full-width rows follow this explicit diagonal start pattern:

| Output row | Upper diagonal and primary-column starts | Lower diagonal and primary-column starts |
|---|---|---|
| `Y=15`, `X=1…62` | `n=30`, `u=0…30`, `P=1,3,…,61` | `n=31`, `u=0…31`, `P=0,2,…,62` |
| `Y=16`, `X=1…62` | `n=32`, `u=1…31`, `P=1,3,…,61` | `n=33`, `u=2…31`, `P=2,4,…,60` |

For each listed start `P`, the near and far cells are `P` and `P+1`; only the final start on each diagonal also supplies its endpoint at `P+2`. The upper endpoint lies outside the mask on both rows. The lower endpoint lies outside at `Y=15`, but at `Y=16` it is the included right-edge cell `X=62`.

Along the entire left edge, the lower group is the far sample of its first primary for `Y=0…15` and absent for `Y=16…31`. Along the right edge, it is the near sample of its last primary for `Y=0…15`, its endpoint for `Y=16…30`, and absent at `Y=31`. Saved cells are ordered by ascending `X`, with ascending `Y` within each column, skipping cells outside the mask.

## Q2 — Integer channel arithmetic

For each of R, G, B independently, with opaque primary channel `a` and opaque companion channel `b`, define `d = trunc((b−a)/4)`, where `trunc` is toward zero even for a negative difference. For a transparent or absent companion with an opaque primary, the equivalent is `d=0`. The following values are for the group from a single diagonal:

| Group | Channel value |
|---|---|
| Near | `a + floor(d/2)` |
| Far | `a + 2d + floor(d/2)` |
| Endpoint | `a + 4d` |

The near and far values represent the means of the respective interpolation offsets `(0,1)` and `(2,3)` in quarter steps, not percentages rounded through floating point. The endpoint is the offset-4 value alone; a remainder in the original difference can prevent it from reaching `b`. When both diagonal group values `A` and `B` are opaque, the final channel is `floor((A+B)/2)`, **after** each group's own rounding. Every mean of two actual channel values chooses the lower integer on a half, never ties-to-even or half-up. In the rearranged formulas, `floor(d/2)` consequently rounds a negative half down; the separate division forming `d` truncates toward zero. For example, `a=20`, `b=13` gives `d=−1` and group values 19, 17, 16; a final opaque mean of 10 and 11 gives 10. For valid 8-bit opaque inputs the values stay in range without clipping.

## Q3 — Transparency

Transparency is not averaged as a color or treated as partial alpha. The first input is decisive whenever a pair has a transparent input; a missing sample counts as transparent. For a source pair, “first” is the primary and “second” its right companion. For the final pair, “first” is the upper diagonal group and “second” the lower one. The endpoint has only its first horizontal sample and retains it.

| First | Second | Source pair | Upper/lower group pair |
|---|---|---|---|
| Transparent | Transparent | Transparent | Transparent |
| Transparent | Opaque | Transparent | Transparent; lower color does not fill it |
| Opaque | Transparent | All groups retain primary color | Upper color unchanged |
| Opaque | Opaque | Interpolate per channel as in Q2 | Rounded-down per-channel mean as in Q2 |

The editable transparent pixel value is the signed sentinel `−1`, not a visible RGB color. A transparent cell in the saved `.iso` diamond is written as RGB bytes `(0,1,2)`, which are recognized as transparent on reload. An opaque conversion result that happens to equal this RGB triplet is still an opaque color in the editor but is indistinguishable from the key after saving and reopening.

## Q4 — Exact edge, unused pixels, and positions outside

The retained/saved mask is the exact 64×32 diamond defined in the existing [Isometric tiles specification](../spec/formats/tiles.md#isometric-tiles): for `k=min(Y,31−Y)`, each row `Y` stores columns `31−2k` through `32+2k` inclusive. It contains 1,024 cells; only rows 15 and 16 are 62 pixels wide (`X=1…62`), and top and bottom rows contain `X=31…32`. The mapping identifies 64 distinct sample-bearing coordinates outside the mask: `(30−2Y,Y)` for `Y=0…15`; `(33+2Y,Y)` and `(34+2Y,Y)` for `Y=0…15`; and `(95−2Y,Y)` for `Y=16…31`. For the first coordinate, Q1 gives the lower diagonal `n=2Y+1`; its first primary has `u=0`, so `P=31+2u−n=30−2Y`, one column left of the mask's `31−2Y` boundary. The coordinate `(64,15)` is outside the nominal `X=0…63` rectangle; whether the temporary buffer materializes this endpoint is not established. The permanent editor redraw excludes positions outside the mask and clears held off-mask cells to `−1`; only mask cells occupy bytes in `.iso`. No in-mask pixel is shifted to accommodate the discarded positions.

No one of the 1,024 nominal source positions is always discarded by the geometry: each is primary for at least one retained cell when its group is observable. That does not guarantee a color survives (a transparent upper group suppresses the lower group; integer arithmetic can also erase a contributor's influence). Samples outside the mask and contributions occluded at a diagonal boundary do not survive in the permanent result. Source pixels are not kept in a separate remainder area of the resulting tile.
