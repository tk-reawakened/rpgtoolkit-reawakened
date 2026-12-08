# Terrain diagonal context and tile identity

**Status:** Decision evidence; the opt-in exact matcher and native contract path are implemented. Actual source-derived compiled-scene seam proof remains outstanding.

## Finding

The current `blob-8` matcher deliberately reduces a neighborhood to 47 situations by omitting a diagonal whenever either adjacent cardinal bit is `other`. That reduction is deterministic, but it can select one tile identity for legal whole-scene neighborhoods whose source-faithful tile crops are different. A fixed compiled tile cannot render both source crops at once.

The minimal reproduced case is transition `water-on-grass`, cell A with cardinal mask `n=0,e=0,s=1,w=0` and omitted `se`. Two legal east-neighbor cells differ only by their diagonal occupancy: B has `n=0,e=0,s=0,w=1` in one scene, and `n=0,e=0,s=1,w=1,sw=1` in the other. A selects the same `water-on-grass-n0e0s1w0` tile ID, but the independent supplied-source painter produces A crops that differ in 40 of 1,024 pixels, with maximum RGB channel delta 169; their east edge differs at rows 25, 28, 30 and 31. The compiled A output is one fixed tile, so it cannot equal both source outputs.

The same diagnostic measured 4 differing source pixels for `road-on-paving-n0e0s1w0` and 19 for `paving-on-grass-n0e0s1w0`. Separately, decoding the compiler-emitted `.tst` tiles from the two real outdoor scenes found 73 mismatched joins among 1,668 in Woodland Route and 46 among 1,150 in Village Green. Those are emitted-output observations, not atlas-source or image-decoder discrepancies. The fixed 47-state contract should not claim to pass them.

## Evidence and method

- [Issue #4700](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4700) records the minimal omitted-diagonal counterexample and the required format decision.
- [PR #4729](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4729) carries the independent source-painter diagnostic at `media/basic-demo/workbench/scenery/diagnose-seam-contract.py` and reports compiled `.tst` joins decoded from actual emitted bytes. The diagnostic is intentionally outside the normal gate; it does not assert that every transition is solvable by the current reduced model.
- The source painter reads supplied transition frames from the authored sample grids and compares independently generated crops for legal neighboring occupancy. It does not call the production tile painter. Compiled joins are read back from the emitted `.tst` payload, not re-read from source atlas PNGs.

## Decision and compatibility boundary

Keep `cardinal-4` and the existing 47-state `blob-8` behavior unchanged. Add an explicit `blob-8-exact` mode, pinned to `builtin/neighbour-match@1.1.0`, that retains all eight neighbor bits and exposes 256 situations. Exact mode is opt-in; it does not migrate existing recipes or imply that all artwork has a seamless source treatment. Source-backed packs must append new tile documents and output slots without changing existing IDs, pixels, or allocations. A complete matcher proof is insufficient by itself: the actual compiled `.tst` pixels and representative native scene builds must also pass.

## Verification

- Focused checks verify unchanged 47-state `blob-8` behavior, 256 exact contexts, rejection of an invalid resolver pin, strict terrain coverage values, and the exact-mode scene-build and editor-role paths.
- The released scenery packs carry an exact terrain per transition family (`<family>-exact`, appended tiles and slots; the 47-state terrains stay the default). `media/basic-demo/workbench/scenery/seam-check.py` paints every exact situation with an independent scene painter and records each tile's SHA-256 in `proof/exact-witness.json`; `packages/editor-model/test/scenery-exact-terrain.test.ts` compiles each situation through the real scene compiler and requires the decoded emitted `.tst` tile to match that hash in full. The compiled sample boards have no mismatching tile joins.
- Not established: the reduced 47-state terrains keep the omitted-diagonal limitation, the nested road-in-paving sample relies on tile overrides, and supplied-source rights and broader scenery acceptance remain open.
