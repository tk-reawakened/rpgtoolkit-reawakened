# Scenery family workbench (Epic 33.3, #4381)

Authoring sources and scripts for the reusable terrain, buildings and interiors packs.
Released files are generated; edit the scripts and tables here, not the output.

## Pipeline

| Step | Script | Writes |
|---|---|---|
| Surfaces | `build-materials.py` | `materials/*.png` (32-pixel textures), `materials.json` |
| Terrain tiles | `build-terrain.py` | `Bitmap/library/scenery/terrain-*.png`, `terrain.json` |
| Cut sprites | `build-sprites.py` | `Bitmap/library/scenery/{nature,buildings,furniture,building-parts,cave-dressing}.png`, `sprites.json` |
| Documents | `build-library.py` | `content/library/*/` packs, tile documents, tilesets, `library.json` |
| Tile-output and scene proof | `seam-check.py` | `proof/edge-painter-scenes.png`; independently verifies every legal cardinal pair, canonical shared-edge profiles, all 47 reduced states, omitted-diagonal invariance, 2x2 source scenes, and mixed wood-floor joins |
| Legacy painter diagnostic | `diagnose-seam-contract.py` | preserves the pre-normalization source-painter counterexample for the same-ID omitted-diagonal limitation; intentionally exits nonzero and is outside the normal gate |
| Samples | `verify-scenery.mjs` | `proof/*.png`, `proof/report.json`; builds six boards through the real scene build |
| Comparison | `compare.py` | `proof/style-comparison.png`, `proof/scene-fidelity-comparison.png`; the latter places two boards built through the real scene compiler side by side |

Python scripts need Python 3.10+, Pillow, NumPy, SciPy and (for `build-library.py`) PyYAML.
`verify-scenery.mjs` needs `pnpm build` at the repository root first.

## Where the art comes from

- **Surfaces:** the archive's own 32-pixel terrain samples (`workbench/terrain-samples`,
  `workbench/house-ground`), used unchanged except for a two-pixel wrap blend so a tile
  repeats. `dirt-trail` is an edge tile, so its interior is used as the fill.
- **Additions for materials with no supplied design:** sand, wood floor, tile floor, cave
  floor, cave wall. Generated with OpenAI image generation through the Codex CLI
  (`generate.sh`), passing the supplied terrain sheets, atlas and buildings as reference
  images. Prompts: `prompts/terrain-materials.txt`, `prompts/wall-materials.txt`.
- **Buildings:** the six archived assemblies and the archived wall, roof, door and trim
  modules are used as supplied (the archived atlas is copied byte for byte into the pack).
  Five new assemblies (timber cottage, stone inn, clubhouse, cave entrance, woodland
  shelter) are additions drawn in the same direction from those references
  (`prompts/buildings-1.txt`).
- **Trees, rocks, flowers, cave dressing, furniture, doors and windows:** additions with no
  supplied counterpart (`prompts/*.txt`).

`prompts/` keeps every prompt verbatim. `materials.json` and the archived sheets record the
tool and session; the pack notices record the same in plain words.

## Rights

The supplied sheets were made before this work and their generation tool and prompts were
not recorded. Their rights are recorded as `NOASSERTION` in the packs: the project's CC0
dedication covers them only to the extent the project holds rights, and no pack may be
called rights-cleared until Jensen confirms those sheets. The generated additions are
recorded with the service (OpenAI image generation) and its terms, plus the exact reference
inputs.

## Visual fidelity pass (partial; not release acceptance)

Generated additions are quantized and reduced to coarser pixel clusters at game scale. The wood-floor source produces three offset-derived variants with aligned plank rows, and the inn proof uses all three together. Water, road and sidewalk transitions compose the supplied bank/curb treatments. For each of five transition families, `seam-check.py` checks all 676 legal adjacent state pairs in each cardinal direction, compares independently rendered tile outputs with the shipped atlas, and toggles unassigned source cells; it also checks all 18 ordered mixed wood-floor joins. The checker assembles every one of the 16 binary 2x2 source scenes per family, compares compiled tiles against an independent source painter, and checks each shared edge profile.

The append-only grass and paving fill variants preserve each source tile's interior and existing tile IDs/slots, while adopting shared edge profiles; the checker verifies their profiles, source pixels and packed outputs.

The source painter selects a canonical edge strip from each side's cardinal material state. Each profile uses the top row and left column of that material's first authored tile; the shared corner is selected from actual authored edge pixels by minimum total RGB distance, never averaged. Derived variants apply these strips without changing their originals or interiors. The diagnostic `diagnose-seam-contract.py` is deliberately different: it records why the former per-tile painter could not reproduce every full source-painter pixel under the 47-state contract. It remains an intentionally failing counterexample, not a check of the new painter or evidence against the current proof. The history and remaining contract decision are tracked by #4654 and #4700; keep both open for review.

`proof/style-comparison.png` distinguishes supplied archive art from additions and shows supplied-edge/composed-transition pairs. `proof/scene-fidelity-comparison.png` is built from the real woodland-route and village-green scene renders; it is a composition comparison, not a clean player screenshot. `proof/edge-painter-scenes.png` shows four representative occupancy patterns per transition family, each with the independent source render beside the packed-atlas render.

This does **not** establish release acceptance: supplied-source rights remain `NOASSERTION` pending owner confirmation, and the broader pack inventory, placement/collision/walk-behind acceptance and independent non-demo creator proofs remain outstanding. The scenery story is still draft; neither this pass nor its visual proof claims otherwise.
