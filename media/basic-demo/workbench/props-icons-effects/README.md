# Props, icons, effects and vehicles (story 33.5)

> **Procedural set withdrawn.** Owner review rejected the flat procedural art as not matching the
> supplied work. Its generated release packs were removed from `content/`; the drawing sources and
> previews stay here as draft history and must not be merged as release assets. The owner-supplied
> street-prop, lighting and vehicle art is the source of truth and is published as the `archived-*`
> packs. Missing families are produced only as reference-conditioned additions, with the executed
> tool call and hashes recorded; nothing supplied is replaced.

## What ships


> **Owner confirmation (recorded 2026-12-06 UTC).** Asked whether this material incorporates anyone
> else's artwork, music, templates, samples or tools, Jensen answered verbatim:
> “all that was made by me and my AI tooling. so yes CC0 is fine”. This records the owner's CC0 grant
> for their own contribution. It does not record the applicable provider account terms, which are
> assessed below.

| Pack | Kind | Contents |
|---|---|---|
| `archived-vehicles` | library | Five supplied vehicle designs and seven colour variants, four parked views each, preserved as supplied |
| `archived-street-props` | library | The supplied street-prop set (bench, mailbox, potion vending, recycling, posts, signs, hydrants), preserved as supplied |
| `archived-lighting` | library | The supplied lighting set, preserved as supplied |
| `world-props-additions` | library | Ten reference-conditioned modern market-street props (stall, noticeboard, planter, cafe table, bicycle rack, crate, barrel, arch, tool shed, laundry line) with anchors, footprints and walk-behind |
| `traditional-extras` | library | Two less futuristic props, a stone well and a wooden cart, with the same pixels, anchors, footprints and walk-behind as the released sheet. Creator-facing extras; the Demo theme does not select them |
| `item-icons` | library | 25 reference-conditioned 32×32 item, equipment, action and chest icons, including the Demo's herbs, lunch, potion, pendant and mascot |
| `combat-effects` | library | Eight reference-conditioned 48×48 effects as frames and `.anm` clips, one per advertised combat/interaction role |
| `demo-theme-props` | theme | The Demo's named selection over the released packs; it copies no artwork |

The audited inventory is 43 distinct world-prop designs (31 supplied designs plus 12 additions), five
vehicle designs with colour variants, 25 icons and eight effects. Every pack lives at
`content/library/<pack>/` or `content/theme/<pack>/` as `pack.json` + `files/`.
`content/library/archived-art.family.json` is this family's manifest: it lists each pack, the
inventory requirement status, the per-icon/per-effect proof inputs and the supplied-art provenance.

## Rebuild and checks

Provider terms assessment (2026-12-06): the Codex image receipts identify one OpenAI provider, its built-in image tool and a creator-account marker; they do not identify the governing plan. OpenAI's individual Terms of Use and business Services Agreement section 4.1 (both effective 2026-01-01) assign OpenAI's interest, if any, to the user or customer, and no chest-specific exception is recorded. Where the exact route is unknown it is recorded as unknown, not as a restriction. The separate byte-lineage caveats for transformed sheets remain lineage notes, not licence limits.

```bash
# regenerate the reference-conditioned releases, .anm clips, theme selection and family manifest
pnpm exec tsc -b packages/core
python3 media/basic-demo/workbench/props-icons-effects/build_icons_effects.py

# pack hashes/notices, tkrpack parsing, atlas crops and family consistency
python3 media/basic-demo/workbench/props-icons-effects/check_packs.py

# non-demo scene: the archived packs plus two additions through buildScene and the real engine
node media/basic-demo/workbench/props-icons-effects/check_scene.mjs

# declared proof inputs: every clip decodes and its frame references/count/delay match
node media/basic-demo/workbench/props-icons-effects/verify_family_proofs.mjs

# real inventory over released icons, light and dark, with a use action that changes the screen
node media/basic-demo/workbench/props-icons-effects/candidates/icons-1/inventory_check.mjs

# every released effect clip played by the engine over light and dark backgrounds
node media/basic-demo/workbench/props-icons-effects/candidates/effects-1/effects_check.mjs
```

The archived packs are rebuilt by `build_archived.py`; the procedural `build.py`, `check.py` and
`proof.mjs` describe the withdrawn set and are not the current release path.

### Publication is fail-closed

`build_icons_effects.py` no longer replaces pack folders in place. It checks every derivative it is
about to publish against `candidates/derived-outputs.json` (a reproducible recipe, or a reviewed
digest with a note) and publishes exactly the bytes it verified, builds the complete replacement
off-tree, requires every existing destination pack to match its own `pack.json` byte for byte — no
unlisted file, symlink, partial or hand-edited file — and only then swaps it in. `clips.json` is
tied to `candidates/published-outputs.json`, so a hand-edited clip spec is refused rather than
overwritten, and the family manifest is re-read before it is replaced. A refusal exits non-zero
before the first write and leaves the tree untouched; completed swaps are rolled back if a later
destination changes, and a backup that cannot be restored is retained. Unpublished artist handoffs
are never deleted: the builder refuses and names them.

```bash
# digests and recipes: re-runs the adopters and reports reproduced/differs (about 8 s)
python3 media/basic-demo/workbench/props-icons-effects/derived_outputs.py --check

# refusal cases and idempotent rebuild against a mirror workspace
python3 media/basic-demo/workbench/props-icons-effects/test_publish_safety.py
python3 media/basic-demo/workbench/test_publish_guard.py
```

One published icon is retained as reviewed bytes: `action-guard` is unchanged and bound as a
`reviewed-digest` in `derived-outputs.json`, and the pack notice names it as reviewed bytes rather
than claiming the grid-split recipe or an origin. Replacing those pixels would be a separate
creative decision; changing them requires
`derived_outputs.py --update --approve-reviewed <path> --approval-note <text>`, which records a new
approval instead of carrying the old note onto new bytes.

Run results at the time of writing:

- `check_packs.py`: OK — six library packs and the theme selection keep their recorded sizes and
  hashes; `check_tkrpack.mjs` parses all five scene packs (48 + 30 + 22 + 10 + 2 assets).
- `check_scene.mjs`: eight placements (six supplied, one modern addition, one traditional extra), 19,972/19,972 engine pixels
  exactly match the released atlases, 15 vectors, zero diagnostics.
- `verify_family_proofs.mjs`: 25 icons and 8 effects verified; every clip decodes with six frames at
  0.08 s and the declared frame references.
- `inventory_check.mjs`: twelve representative released icons rendered from real stacks on light and
  dark panels. The stock `itemmenu()` opens, its Use action consumes the potion, the HP bar grows from
  101 to 201 painted pixels, and every other icon stays. This covers twelve of the 25 released icons,
  not all of them.
- `effects_check.mjs`: all eight clips play through the engine on both backgrounds; every source frame
  is checked over both panels for at least 8 visible pixels and average contrast ≥ 20; sampled engine
  frames keep positive changed area and average contrast. Attack, heal and support are labelled
  compared against the same scene with clips disabled. Sparse tails are preserved and the source check
  asserts a single peak with non-increasing fade (no peak-copy rebound).
- `docs/spec/engine/battle.md#optional-action-effect-presentation` specifies the optional
  new-product contract, and `stock/stock_battle/startup.prg` binds `actionEffect` to one-shot pinned
  playback at the fighter's resolved slot; legacy `animate` remains the stance/action callback.
- `demo-theme-props/pack.json` now carries a provider `selection` mapping direct dependency ids to
  exact manifest file paths. `packages/editor-model/test/content-pack.test.ts` proves the shipped
  theme installs its 12 selected icons and effect clips, omits unselected icons, includes dependency
  notices, and refuses an unknown path.
- `packages/core/test/battle-action-effects.test.ts` uses legal Special/Items menus for attack, heal
  and support, asserts the exact slot x/y, and compares against the same resolved action with the
  effect hidden. Captures are opt-in with `BATTLE_ACTION_EFFECTS_RECORD=1`. Individual durations are
  attack 1.02 s, heal 0.89 s, support 0.88 s, stance-only 0.80 s, replacement+finish 1.56 s (historical
  local timings). The old 2.5 s #4667 bound came from those measurements; the current CI unit shard
  observed 9503 ms for attack and 11338 ms for replacement+finish. The contexts differ and the available
  evidence does not establish why, so 2.5 s is not a current CI bound. #5132 now tracks all nine
  duration rows in this file because its saved-state-start work covers their repeated full-engine
  setup; #4667 is the original narrow screen-effect rationale, not a second current duration owner.
  The visual assertions retain real battle boot, legal menus, target/action resolution, overlay refresh,
  and pinned rendering. Core test typecheck passes. Fast probes cover a stale
  target cursor, inactive rejection, begin reset queued after finish, and a real AI dispatcher special
  after a real player target menu, asserting the exact damaged actor's slot (0.51–0.75 s). Core test
  typecheck passes.
- `packages/core/test/battle-actions.test.ts` (focused test, 101 ms) asserts exact action dispatch
  order for direct calls; it is instrumentation, not the visual claim.
- `geometry_occlusion.mjs`: actor-only control differences are asserted; the rune lamp, stall, well and
  cart are checked on both sides.
- `geometry_check.mjs`: real movement-phase cases block a vehicle from the front and back and block a
  tall rune lamp; a blocked case must name a solid vector (not a board edge) within 40 px of the
  footprint. The garden arch run must clear the far edge (y < 260), not merely cross y=300, and the
  actor must stay inside the 34 px opening while crossing the posts.

Captures are beside those scripts: `inventory-before.png`, `inventory-after.png`,
`effects-t20.png`, `effects-t36.png`, and the scene capture in `previews/archived-scene-1x.png`.

## Placements inside a project

The `.tkrpack` files are written to `Bitmap/library/packs/`. The scene contract names a pack by its
project path and does not constrain the folder; `Bitmap/` is one of the reserved project folders the
release manifest permits. `.tkrpack` is authoring-only and is excluded from exported packages by the
existing packaging rule; a scene is lowered to its `.brd` and generated images before play or export.
Put a tall prop and its under vector together on a tile-free objects layer above the ground-tile
layer, with the actor on that layer (E-30), or the prop draws over the actor even when in front.

## Rights and provenance

The archived packs record owner-supplied sheets: upstream generator, model and terms are not
recorded in the archive and remain unverified; the project dedicates only to the extent it holds
rights and claims no independent clearance. The icon, effect and addition packs record the executed
OpenAI image-tool call (session, date, agent model, image backend), the prompt file, attachment
SHA-256 digests, the raw output hash and every modification. They cite the OpenAI Terms of Use and
make the same rights-only dedication. No missing evidence is described as verified clearance.

## Archived art

The archived vehicle, street-prop and lighting sheets are released as the three `archived-*` packs,
preserved as supplied, with the provenance position above. Their collision authoring is described in
`archived-art.family.json`; the additions add footprints and walk-behind for their own frames. The
2026-12-05 owner correction and the rejected procedural history remain above so the branch history is
not rewritten.
