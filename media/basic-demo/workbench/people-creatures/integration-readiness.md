# Runtime family-pack readiness (not applied)

`build-family-pack.mjs` builds the six repaired roles into the runtime layout the game and editor load, **outside**
`media/basic-demo`. The real `Bitmap`, `Misc`, `Chrs`, `Enemy` and `manifests` trees are untouched; the original Hero/Mum
art is never read for writing. `package-library.mjs` bundles the staged tree into `packs/people-creatures/`, and `publish-library.mjs` publishes the
shared library pack at `content/library/people-creatures/`: accepted `tkr.content-pack` `pack.json` (schemaVersion 1, kind library, version 1.0.0, dependsOn, files relative to
`files/`), notice and exact per-file provenance as payload entries, atlas maps under `Bitmap/*/atlas.json`. Map image
paths use installed-project form (`Bitmap/...`) and resolve from the `files/` tree. Publisher reruns are idempotent and failure-safe: an interrupted `dest → .old` state is recovered before staging validation, and missing staging, an actual rename failure (temp removed before swap) and a broken frame all preserve every payload byte of the old pack (`proof/install/publish-idempotent.json`).

## What the staging build produces

- `Bitmap/characters|creatures/<family>/` — four-direction world frames (4 each) and a 128×256 atlas.
- `Bitmap/battle/<family>/` — five stances × three held cells (the reviewed poses are single static cels; the three
  cells are identical held frames, not claimed as animation) and a 192×320 atlas.
- `Misc/characters|creatures/<family>/` — `walk-{south,north,east,west}.anm` (4 frames) and `idle-*.anm` (1 frame).
- `Misc/battle/<family>/` — five 3-frame held clips at 0.35 s.
- `Chrs/people/{townsperson-villager,townsperson-courier}.tem` and
  `Enemy/creatures/{beetle,wolf,wisp,golem}.ene`, written with the repository writers; existing family stats reused.
- `workbench/people-creatures/atlases/<family>-{world,battle}.json` maps with the packed-atlas format.
- `integration-manifest.json` — every staged path plus the licensing/remaining-work notes.

## Validation run on the staging tree

- 319 staged files; the shared library pack lists 320 payload files (including maps/notices), 6 roles.
- All `.tem`/`.ene` files parse with `readCharacter`/`readEnemy`; 78 `.anm` clips read back; 0 missing frame images.
- 186 atlas cells compared byte-for-byte with their source frames: 0 mismatches; all 12 atlases are the expected sizes.
- `verify-staging.mjs` checks each staged walk frame order and delay against the reviewed candidate ANM, each idle against the reviewed idle ANM or standing cel, and each held battle cell: 24 walks / 24 idles / 30 battle clips, 0 failures.
- `world-pack-proof.mjs` hydrates the shared `.tem`, boots a live board (no held startup screen), drives the actor south
  and rasterises **engine draw-list** output at two positions (`engine-before.png`, `engine-after.png`) with a positive
  actor displacement and a non-zero changed-pixel count asserted. A separate registration check (`world-before.png`,
  `world-after.png`) paints the decoded south-01 cel at the two actor offsets and compares sprite pixels (939 px, dy 8,
  0 mismatches); that is registration evidence, not an engine screenshot.
- Manifest validation: 320 files, 2 sources (method ai-assisted/procedural), SHA-256 all matching; notice is a payload entry; 0 missing per-cel provenance sources.
- Side walks use opposite-leg contacts: `verify-gait.mjs` reads the Darren east/west boot halves and asserts the shaded far boot swaps sides between contacts A and C (left/right brightness 201/161 vs 155/198 east; mirrored west), so the two contacts are not the same foreground leg (`proof/gait-anatomy.json`). This corrects the #4670 cycle; it is a contact-identity check, not a full locomotion closure.
- `battle-playback.mjs` captures the stock battle surface while the golem's pinned fight animation is active (`proof/playback/battle-action-fight-3.png`, tick 44): the enemy visibly lunges over the message bar while "Golem acts", so this is an actual action stance rather than a rest opening. It is an enemy action driven by the stock package, not a player-selected attack sequence.
- `pack-boot.mjs` boots a real engine game from the bundled pack, loads the staged `.tem`/`.ene` and 3-frame battle
  clips through the game's own asset areas, starts a real stock battle, and stops after the focused 64 battle ticks /
  four scenes; it requests the staged character, enemy, ANMs and battle cells with zero diagnostics
  (`proof/playback/pack/`). It does **not** claim atlas/world-clip loading; `world-pack-proof.mjs` covers those.
- `editor-pack-proof.mjs` opens shared-pack walk/battle animations and character files through the real editor document
  codecs; it checks 4-frame walks, 3-frame held battle clips, 4+4+5 character slots, every frame image, every clip
  reference and every atlas map frame against the pack.
- `package-library.mjs` writes `packs/people-creatures/` (282 files + `manifest.json`, `catalog.json`, notice, LICENSE)
  with SHA-256 per file and a `generated-image-tools` source; the manifest validates byte-for-byte. Editor and game
  proofs both run against that bundled pack.

## Licence/provenance correction required before release

The existing family manifest describes the new art as **procedural**. These repaired cels were produced with OpenAI
image-generation tools and then cropped/retouched. Before applying to the archive, the family manifest and notice must
gain a truthful `generated-image-tools` source: method generated; tool OpenAI image generation via codex; provider terms
as linked by OpenAI; inputs the project's own CC0 procedural reference frames/atlases plus text prompts; modifications
crops, downscales, contact-point placement, leg redraws and held frames. The CC0 dedication applies only to the extent
the project holds rights and is not a claim that provider terms are irrelevant. No third-party image input was used.

## Still gated

Application to `media/basic-demo` waits for the independent 1x review of `ad057d74e` to pass. The staging tree and
scripts are preparation, not delivery; the PR stays draft and no acceptance/rights claim is made.
