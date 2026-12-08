# Props family consumer-proof design (33.5)

Status: design for the missing families and their acceptance proofs. No new artwork here; the
supplied vehicle/street/lighting art is not replaced.

## Inventory metadata and gate

`content/library/archived-art.family.json` now carries a structured `inventory`: provided assets per
pack, contract minimums as rows with `met`, `missing` or `needs-audit`, and the proof requirements.
`report_inventory.py` (with `pack_assets.mjs`) checks the declared counts against the actual packs
and prints every gap: currently vehicles met; world-prop distinct count needs an audit; icons,
effects and the theme are missing. `--strict` exits non-zero while any family is missing. It never
invents a distinct-design count and never treats supplied art as replaceable.

## Stock-inventory proof (icons)

Requirement: prove the released icons are usable by a non-demo inventory at game scale, not a
picture gallery.

The stock `items` screen prints handles and quantities and has no icon binding (E-81 provider
context). The supported way to show icons is an authored `menuProviders.items` RPGCode provider:

1. Author ordinary `.itm` definitions for the demo's items (three herbs, Packed Lunch, potion,
   pendant, mascot) and give each stack a stable `source`/handle.
2. A game-authored item-to-icon map (`Bitmap/library/icons/<id>.png`) is ordinary data, not an
   engine binding; it is recorded as part of the proof project.
3. The provider reads `context.inventory.items`, draws the matching icon with `setimage` at 32x32,
   prints the name/quantity, and on confirm calls `context.inventory.use({ entryId, actorId })`.
4. Assertions: the same stacks appear in the rendered rows and as inventory state; one Use on a
   potion changes the party member's displayed HP in the same frame set; every displayed icon pixel
   matches the released PNG; run on light and dark panels at 1x.
5. Blocked until icons and item definitions exist; the proof must not substitute the rejected
   procedural icons.

## All-effects proof

Requirement: all advertised effects read on light and dark scenes and their clips point at the
declared frames.

1. The family manifest declares each effect with clip path, frame paths, frame count and delay.
2. `check_effects.mjs` decodes every clip with core `readAnimation`, compares the frame list, count
   and delay with the manifest, and fails on any missing/mismatched frame.
3. Two 640x480 boards (light paving, dark road) play every clip with `pinnedanimation` at actor
   scale; capture one frame per clip per scene and assert non-background pixels with the minimum
   contrast already used by the withdrawn family checker (outline >= 3:1 on light, body share on
   dark). The proof renders every clip, not a subset.
4. Blocked until effects exist; the checker must fail loudly when the manifest is empty rather than
   pass silently.

## Gates in code

- `verify_family_proofs.mjs` reads `proofInputs` from the family manifest. With no icons/effects it
  exits 2 (`BLOCKED`), so it cannot look green while the families are missing. With declarations it
  decodes every clip and compares frame references/count/delay, and checks every icon file and its
  item source/handle.
- Walk-behind requires the prop and its under vector on a layer above the ground-tile layer (E-30); the two-floor `geometry_occlusion.mjs` proof covers both sides on a patterned backdrop.
- `geometry_check.mjs` runs representative movement-phase steps against supplied assets and records
  `content/library/geometry-review.json`: bench, vending machine, ground lamp and vehicle block;
  the wall-mounted sconce has no solid and is passed through intentionally; under vectors are 0 and
  recorded as an explicit limitation for reviewer decision.

## Current state

- Supplied art packs render in a real engine scene (14,978/14,978 exact pixels).
- Candidate stall passes matte/anchor/readability and has depth + movement-phase collision proofs;
  it is still a draft candidate, not release art.
- No icons/effects/theme in the release tree; their proofs stay blocked, not green.
