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
| Tile-output proof | `seam-check.py` | reads the shipped tile catalog and atlas; independently verifies every legal cardinal pair, mixed wood-floor joins, and output invariance when omitted-diagonal source cells change |
| Whole-scene seam diagnostic | `diagnose-seam-contract.py` | builds real source neighborhoods for legal two-cell joins; writes a focused source/compiled comparison and JSON with shared-boundary errors; intentionally exits nonzero while #4654 is unresolved |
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

Generated additions are quantized and reduced to coarser pixel clusters at game scale. The wood-floor source produces three offset-derived variants with aligned plank rows, and the inn proof uses all three together. Water, road and sidewalk transitions compose the supplied bank/curb treatments. The tile proof checks all 676 legal adjacent state pairs in each cardinal direction for each of five transition families, covering all 47 reduced neighbourhood states on both sides. It merges each pair into one partial source board, independently compares the resulting two tile outputs with the shipped atlas, and repeats with the unassigned source cells toggled; no omitted-diagonal output changes were found. It also checks every ordered mixed wood-floor join against the authored variant edges.

`seam-check.py` proves per-tile output agreement against reduced 3x3 states and pair-composition invariance; it is **not** a whole-scene boundary-continuity oracle. `diagnose-seam-contract.py` builds legal paired cells into one source scene and records both same-ID output changes when an omitted diagonal varies and the fixed-edge conflict with independently selected surrounding-material variants. For water and paving, the same retained A tile faces four grass tile variants with four distinct 32-pixel west-edge profiles; for road it faces two paving variants with distinct profiles across all 32 pixels. No single A-edge profile can preserve every such legal B tile boundary. Resolving that requires an explicit shared-edge/variant-selection contract or a format/slot change; neither is silently assumed here. The committed diagnostic exits nonzero and remains outside the normal gate. The unresolved seam defect is tracked by #4654; the docs-first tile-selection decision is #4700.

`proof/style-comparison.png` distinguishes supplied archive art from additions and shows supplied-edge/composed-transition pairs. `proof/scene-fidelity-comparison.png` is built from the real woodland-route and village-green scene renders; it is a composition comparison, not a clean player screenshot.

This does **not** establish release acceptance: supplied-source rights remain `NOASSERTION` pending owner confirmation, and the broader pack inventory, placement/collision/walk-behind acceptance and independent non-demo creator proofs remain outstanding. The scenery story is still draft; neither this pass nor its visual proof claims otherwise.
