# Scenery family workbench (Epic 33.3, #4381)

Authoring sources and scripts for the reusable terrain, buildings and interiors packs.
Released files are generated; edit the scripts and tables here, not the output.

## Pipeline

Provider terms assessment (2026-12-06): Google's general terms and its March 2026 Gemini API/AI Studio terms disclaim ownership of original generated content, so the owner's CC0 grant is not undermined by an unrecorded Gemini route; the exact route is recorded as unknown, not as a restriction. The supplied sheets and crop lineage stay as recorded.


> **Owner confirmation (recorded 2026-12-06 UTC).** Asked whether this material incorporates anyone
> else's artwork, music, templates, samples or tools, Jensen answered verbatim:
> “all that was made by me and my AI tooling. so yes CC0 is fine”. This records the owner's CC0 grant
> for their own contribution. It does not record the applicable provider account terms, which are
> assessed below.

| Step | Script | Writes |
|---|---|---|
| Surfaces | `build-materials.py` | `materials/*.png` (32-pixel textures), `materials.json` |
| Terrain tiles | `build-terrain.py` | `Bitmap/library/scenery/terrain-*.png` (into the atlas stage when `TKR_SCENERY_PACK_ROOT` is set), `terrain.json` |
| Cut sprites | `build-sprites.py` | `Bitmap/library/scenery/{nature,buildings,furniture,building-parts,cave-dressing}.png` (into the atlas stage), `sprites.json` |
| Documents | `build-library.py` | `content/library/*/` packs, tile documents, tilesets, `library.json` |
| Tile-output and scene proof | `seam-check.py` | `proof/edge-painter-scenes.png`; independently checks legal cardinal tile pairs, canonical shared-edge profiles and the 47 reduced states. Its omitted-diagonal check compares only after reduction; its 2x2 panels stitch independently rendered tiles rather than jointly paint a scene. |
| Legacy painter diagnostic | `diagnose-seam-contract.py` | preserves the pre-normalization source-painter counterexample for the same-ID omitted-diagonal limitation; intentionally exits nonzero and is outside the normal gate |
| Samples | `verify-scenery.mjs` | `proof/*.png`, `proof/report.json`; builds six boards through the real scene build and checks compiled outdoor tile joins from the emitted tile references |
| Comparison | `compare.py` | `proof/style-comparison.png`, `proof/scene-fidelity-comparison.png`; the latter places clean 1x woodland-route and village-green compiler renders side by side |

Python scripts need Python 3.10+, Pillow, NumPy, SciPy and PyYAML (the library builder now validates
the atlas PNGs it publishes).
`verify-scenery.mjs` needs `pnpm build` at the repository root first.

`build-library.py` publishes fail-closed. The sprite and terrain producers refuse to run without
`TKR_SCENERY_PACK_ROOT`; they write atlases and their metadata into that external stage and bind both
in `sprites.stage.json` / `terrain.stage.json` (SHA-256 and size). Run the library builder with
`--atlas-stage` so it verifies the metadata, hashes and PNG decode of exactly that run, then publishes
the atlas bytes, the matching `sprites.json`/`terrain.json` and the documents together. A later
no-stage rerun compares both metadata and published atlases with `published-outputs.json` and refuses
if either changed. Without a stage the
builder only accepts a fully published pack (each folder must match its own `pack.json`) and
reuses its atlases; a manifest-less folder refuses, including one with a crafted file at an atlas
name. It builds the complete replacement packs plus `library.json` off-tree, re-verifies every
destination immediately before swapping it, and rolls back on a late change without deleting a
handoff that arrived after a swap. `library.json` is tied to `published-outputs.json`, and
`slots.json` is an input ledger: its allocation is compared structurally, so a formatting-only
edit is preserved, and it is rewritten only when the allocation changed and its bytes still match
the snapshot the run read. An unpublished handoff file is left where it is and reported.

```bash
# producers write only into the stage; the released packs are replaced in one guarded step
mkdir -p /tmp/tkr-scenery-stage
TKR_SCENERY_PACK_ROOT=/tmp/tkr-scenery-stage python media/basic-demo/workbench/scenery/build-terrain.py
TKR_SCENERY_PACK_ROOT=/tmp/tkr-scenery-stage python media/basic-demo/workbench/scenery/build-sprites.py
python media/basic-demo/workbench/scenery/build-library.py --atlas-stage /tmp/tkr-scenery-stage
```

The ordinary tests use a two-tile-per-set fixture so each finishes under a second; they cover
refusal cases, an idempotent rerun, a clean rebuild from a producer atlas stage, corrupt/JPEG/
mismatched stages, no-stage metadata pairing, and the producer's own publication step (including
its refusal before reading inputs). The full released rerun above stays a manual check:

```bash
# full release verification (about a second, not part of the fast ordinary suite)
python media/basic-demo/workbench/scenery/build-library.py
```

Tests (Pillow, NumPy, SciPy and PyYAML required):

```bash
uv run --no-project --with pyyaml --with pillow --with numpy --with scipy \
  python media/basic-demo/workbench/scenery/test_publish_safety.py
python3 media/basic-demo/workbench/test_publish_guard.py
```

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
not recorded. On 2026-12-07, asked how to treat the provisional `NOASSERTION` packs, the owner
answered verbatim: “All the things we create should be CC0.” The packs now record the
project's CC0 dedication for its own contribution, to the extent it holds rights. The
upstream generator and provider terms remain recorded as background, not waived, and no
independent clearance or warranty that no other rights exist is claimed. The generated
additions are recorded with the service (OpenAI image generation) and its terms, plus the
exact reference inputs.

## Visual fidelity pass (partial; not release acceptance)

Generated additions are quantized and reduced to coarser pixel clusters at game scale. The wood-floor source produces three offset-derived variants with aligned plank rows, and the inn proof uses all three together. Water, road and sidewalk transitions compose the supplied bank/curb treatments. For each of five transition families, `seam-check.py` checks 676 legal adjacent state pairs per cardinal direction, compares independently rendered tile outputs with the shipped atlas, and toggles unassigned source cells. It assembles the 16 binary 2x2 occupancy combinations per family from independently rendered tiles, then compares those outputs with an independent source painter; this does not jointly paint or prove visual continuity through an entire scene. The omitted-diagonal comparison reduces both inputs before rendering and uses the reduced-state cache, so it proves invariance after reduction only. The checker also checks all 18 ordered mixed wood-floor edge differences against the source tiles; it is not a general continuity test and a seam already present in the source can pass. `verify-scenery.mjs` separately compiles the sample boards and checks shared-edge pixels from their actual emitted tile references.

The six grass and paving edge-compatible fill variants are appended after the original 206 outdoor tiles at slots 207–212. Slots 1–206 retain their parent bindings exactly. Their interiors and original tiles remain unchanged while their edges use shared source-derived profiles. The compiled sample scenes use the compatible grass variants outside transitions and within fill rules.

The source painter selects a canonical edge strip from each side's cardinal material state. Each profile uses the top row and left column of that material's first authored tile; the shared corner is selected from actual authored edge pixels within the same atlas material family by minimum total RGB distance, never averaged. Derived variants apply these strips without changing their originals or interiors. The diagnostic `diagnose-seam-contract.py` is deliberately different: it records why the former per-tile painter could not reproduce every full source-painter pixel under the 47-state contract. It remains an intentionally failing counterexample, not a check of the new painter or evidence against the current proof. The history and remaining contract decision are tracked by #4654 and #4700; keep both open for review.

`proof/style-comparison.png` distinguishes supplied archive art from additions and shows supplied-edge/composed-transition pairs. `proof/scene-fidelity-comparison.png` is composed from clean 1x renders of the actual compiled woodland-route and village-green scenes, with pixels decoded from each compiler-emitted `.tst` output and without collision, walk-behind or door overlays. The verifier also checks the compiled outdoor tile joins directly. `proof/edge-painter-scenes.png` shows four representative occupancy patterns per transition family, each with independent source tile renders beside packed-atlas tile renders; these are not screenshots of a joint runtime scene.

### Exact-mode terrains (`blob-8-exact`)

Each transition family also ships an appended `<family>-exact` terrain: `blob-8-exact` pinned to `builtin/neighbour-match@1.1.0`, 256 situations, with one appended tile per distinct non-fill situation (160 to 172 per family; identical tiles are shared) plus the family's fill variants. The tiles are appended after every earlier tile, so slots 1-216 of the outdoor tileset and 1-48 of the cave tileset keep their bindings; the reduced 47-state terrains remain the default and are not removed or redefined. A tile is painted from its true eight-neighbour window. The pixels two touching cells share are one line derived only from the six cells around it (the lower or right cell painted with the rows beyond the pair repeated); a neighbour outside the painted material keeps the surrounding material's edge profile, and each tile corner follows the four cells that meet there (surrounding material if any is outside). Both cells therefore derive the same pixels, and the cave floor and wall gain appended edge-compatible fill variants (`cave-floor-2`, `cave-wall-2`) like the outdoor materials.

Evidence:

- `seam-check.py` renders every exact situation with its own scene painter and compares it with the packed tile (0 mismatches over 255 situations in each of five families, with the curb join implemented separately in the checker), then assembles 160 random 8x8 boards per family from those tiles and the fill variants and checks all 17,920 joins (0 errors). The reduced 47-state section of the same script still reports its recorded shared-edge errors; they are printed as a known failure and do not gate the exact result.
- `proof/exact-witness.json` records the SHA-256 of each independently painted tile. `packages/editor-model/test/scenery-exact-terrain.test.ts` compiles every situation of every released exact terrain through the real scene compiler (one board per family, neighbourhoods four cells apart), decodes the emitted `.tst` and requires each full 32x32 tile to match its witness hash; altering a witness hash or an atlas pixel fails it.
- `slots.json` records every `.tst` slot ever allocated for the three generated tilesets. `build-library.py` appends new tiles, reserves the slot of a tile that disappears (`reserved: true`), refuses to reuse a retired id, and each exact row also records the neighbourhood masks it stands for, so `build-terrain.py` matches groups to rows by mask (never by the id's spelling) with a maximum matching, so no live slot is retired while another assignment keeps it (then the larger overlap, the lower slot, the earlier group); a ledger in which two active rows of one terrain own a mask is refused before anything is rewritten, while retired history may overlap. Both generators open the published ledger first: a missing `slots.json` (or a missing tileset in it) stops them unless `--new-ledger` is passed, which is the one deliberate bootstrap: on a fresh checkout run both entry points with the flag in order (terrain, then library) and each starts every section empty while the library writes the complete ledger, after which plain runs need no flag; a ledger with two rows for one tile (ordinary tiles included) or two active rows owning one mask is refused; and both entry points validate every proposed allocation — against the same shared preflight — before the first file changes, so a refusal leaves all generated output byte-identical (including an ordinary tile retired while an allocation still wants it, which the terrain generator now catches before writing any atlas) (`seam-check.py` runs both generators in a copy of the repository to prove it: a fresh `--new-ledger` bootstrap is checked on its own — all three sections, no retired rows, every emitted slot number and tile matching the ledger row for row, and an idempotent unflagged rerun — separately from a published ledger that already carries a retired row, which must keep every row in place and give that row a reserved slot; a partial ledger must recover under the flag; the exact-rule link is checked per tileset, so a retired row in one section never stands in for another section's tile; the refusal fixtures retire an ordinary tile the current recipe still emits and the ledger still holds active, so they keep working once slot 1 is legitimately reserved; and the score's tiers — most live slots, then most shared masks, then lower slot — each have a counterexample that fails when that tier is broken): when identical-tile groups split, merge or split again, a returning mask gets one fresh `-vN` id and an identical regeneration then reproduces the same ids, rows and slots, so an art correction never renumbers or deletes a shipped slot. `seam-check.py` exercises split, merge, re-split, repeated identical regeneration, the maximum-matching counterexample, the ledger rules and retire, and fails against name-based matching.
- `seam-check.py` exits non-zero on any independent check (source-preserving fills, mixed wood joins, slot allocation, exact terrains); the known reduced-state limitation is pinned to exact counts, so a change in either direction also fails until the recorded baseline is deliberately updated. `verify-scenery.mjs` (also with `SCENERY_REDUCED=1`, which requires exactly the recorded 73 and 46 reduced join mismatches, so an improvement fails as well) deletes the previous outputs it will rewrite, and `compare.py` refuses to build the comparison from missing renders.
- The sample boards use the exact terrains (`verify-scenery.mjs`): the compiled woodland-route and village-green boards have 0 mismatching tile joins in their emitted `.tst` output. `SCENERY_REDUCED=1 node verify-scenery.mjs` builds the same boards with the 47-state recipes for `proof/exact-vs-reduced.png`, clean 1x crops decoded from each compiler's `.tst` output.

The road-on-paving exact tiles join each convex corner's two supplied straight curbs into one mitred L (every pixel is a supplied curb-frame pixel; the curb lines come from the single-sided situation so corner tiles meet their straight neighbours), which closes the former gap at the road's ends (#4747). The reduced road tiles are unchanged.

Limits: the village-green road sits inside the paving square; the released paving terrain now names the road in `joins`, so the ring of paving cells resolves through the terrain and needs no per-cell overrides. The broader pack inventory, placement/collision/walk-behind acceptance and independent non-demo creator proofs remain outstanding.

This does **not** establish full story acceptance: the reduced 47-state terrains still carry the omitted-diagonal limitation tracked by #4700 and #4730 (their independent 2x2 check reports 140 output or shared-edge errors), and the cave boundary remains tracked by #4626. The scenery story is still draft; neither this pass nor its visual proof claims otherwise.
