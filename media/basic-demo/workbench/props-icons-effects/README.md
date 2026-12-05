# Props, icons, effects and vehicles (story 33.5)

> **Draft record, not accepted art.** Owner review (2026-12-05) rejected this flat procedural style
> as not matching the previously supplied art. The supplied reference work is the settled direction:
> preserve established identity and appearance, never redesign or substitute it, and leave unknown
> attributes unknown. Do not merge this family from this PR. The reference-guided capability
> investigation is in
> `_bmad-output/initiative-rpgtoolkit-reawakened/epic-basic-demo/discovery/art-generation-capability.md`.

The reusable prop, vehicle, item/action-icon and effect family of the BASIC DEMO starter library. The
family is a separate catalog from the Demo story: nothing here contains demo programs, dialogue or
startup content, and the demo theme is a selection *over* these packs, not a dependency of them.

The binding inventory is the "Reusable library release manifest" section of the
[production contract](../../../../docs/design/basic-demo/starter-contract.md); the pack/manifest
boundary is [release-manifest.md](../../../../docs/design/basic-demo/release-manifest.md) (story 33.2).

## What ships

| Pack | Kind | Contents |
|---|---|---|
| `props-world` | library | 51 distinct world props (55 placeable states): storage, market, town street, garden, farm/camp, fantasy/dungeon, signs, workshops and demo props, each with an anchor, most with a collision footprint and tall props with a walk-behind region |
| `vehicles` | library | Five designs (round hatchback, touring SUV, school shuttle, moped, rune bicycle) in south/north/west/east, plus seven colour variants (12 vehicles × 4 views) |
| `item-icons` | library | 33 distinct 32×32 icons: potions, three herbs, Packed Lunch, pendant, rubber duck, mascot, key, coins, foil, jacket, buckler, shoes, ring, 10 action icons and 7 menu/interaction icons |
| `combat-effects` | library | Ten effects (slash, impact, lightning, heal, support, guard, special, pickup, dust, poison) as 64×64 frame PNGs and `RPGTLKIT ANIM` clips |
| `demo-theme-props` | theme | The curated demo selection: 12 of the props, the five base vehicles, ten icons and six effects; it copies no `Bitmap/library` file and depends on the libraries |

Every pack lives at `content/library/<pack>/` or `content/theme/<pack>/` as `pack.json` + `files/`,
exactly as the release-manifest contract requires. `content/library/props-icons-effects.family.json`
is this family's asset-level manifest: every prop state, vehicle frame, icon and effect with its
purpose, rect, anchor, tags, variant relation and clip path.

## Rebuild and checks

```bash
# regenerate atlases, packs, clips, family manifest and previews (needs Pillow + a built core)
pnpm exec tsc -b packages/core packages/native-data packages/editor-model
python3 media/basic-demo/workbench/props-icons-effects/build.py

# file hashes, provenance, atlas bounds/overlaps, baseline rows, distinctness, icon and effect readability
python3 media/basic-demo/workbench/props-icons-effects/check.py

# independent reuse proof: a non-demo project built and rendered by the real engine
node media/basic-demo/workbench/props-icons-effects/proof.mjs
```

`build.py` draws everything from the scripts in this folder (`pixelkit.py`, `props_small.py`,
`props_large.py`, `vehicles.py`, `icons.py`, `effects.py`); no generated image or model output is an
input. `write-animations.mjs` is the same recipe as the character clip writer. Every script is the
source of its artwork, so a reviewer can edit a shape and rebuild.

`check.py` reads only the finished packs. Results at the time of writing: 118 files, 51 distinct
props, 5 vehicle designs / 7 colour variants / 4 views each, 33 icons, 10 effects; closest distinct
prop silhouettes IoU 0.93 (crate vs chest), closest icons 0.89 (lunchbox vs jacket), weakest effect
body share on a dark scene 61 % (`heal-burst`), every effect outline pixel ≥ 3:1 on a light scene.

`proof.mjs` builds a **non-demo market street** from the two `.tkrpack` files through the editor's
real `buildScene`, boots it in the real headless engine and compares the engine's own screen pixels
with the released PNGs at 1× — 34,086 prop pixels and 15,649 icon pixels compared exactly, 20 pack
placements and 30 generated collision/walk-behind vectors, zero engine diagnostics. It also renders
the ten effects over a dark strip (`previews/reuse-proof-ui.png`) and checks the heal ring's colour.
The two 640×480 captures are `previews/reuse-proof-scene.png` and `previews/reuse-proof-ui.png`.

## Placements inside a project

The `.tkrpack` files are written to `Bitmap/library/packs/`. The scene contract names a pack by its
project path and does not constrain the folder; `Bitmap/` is one of the reserved project folders the
release manifest permits, so a pack-backed project can carry the pack without inventing a new
folder. `.tkrpack` is authoring-only and is excluded from exported packages by the existing
packaging rule; a scene is lowered to its `.brd` and generated images before play or export.

## Rights and provenance

All artwork here is drawn by the scripts in this folder and dedicated under **CC0-1.0**, to the
extent the project holds rights in it; code follows the repository's code licence. Each pack's
`Notices/<pack>.md` and `pack.json` record the method (`procedural`), the tool (Python/Pillow, with
Pillow's MIT-CMU terms and no terms on its output), the empty input list and the modification note.
No third-party image, sample or model output is an input, so there is no missing clearance to infer.

## Archived art and why it is not released

PR #4126 archived vehicles, street props and lighting from sheets Jensen supplied. Those sheets have
no recorded generating tool or terms, so the project cannot dedicate them under CC0 and they are
**not** in any pack. They stay untouched in `media/basic-demo/` and are listed under
`archivedPreserved` in the family manifest. The five archived vehicle designs and their variant
colours were redrawn from scratch here, so the required five-design vehicle inventory is delivered
without depending on unclear rights; the archived street props and lamps are likewise not released,
because the new `props-world` set already exceeds the world-prop minimum on its own.

If the archived sheets later get a complete provenance record, they can be added as a separate
pack; nothing in this family would have to change.
