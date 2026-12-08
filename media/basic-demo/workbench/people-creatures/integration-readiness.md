# Runtime family-pack readiness (not applied)

`build-family-pack.mjs` builds the six repaired roles into the runtime layout the game and editor load, **outside**
`media/basic-demo`. The real `Bitmap`, `Misc`, `Chrs`, `Enemy` and `manifests` trees are untouched; the original Hero/Mum
art is never read for writing. `package-library.mjs` bundles the staged tree into `packs/people-creatures/`, and `publish-library.mjs` publishes the
shared library pack at `content/library/people-creatures/`: accepted `tkr.content-pack` `pack.json` (schemaVersion 1, kind library, version 1.0.0, dependsOn, files relative to
`files/`), notice and exact per-file provenance as payload entries, atlas maps under `Bitmap/*/atlas.json`. Map image
paths use installed-project form (`Bitmap/...`) and resolve from the `files/` tree. Publisher reruns are idempotent and failure-safe under a fail-closed ownership lock: a hard-linked owner file carries PID and token, a live owner is waited for, a stale lock is never stolen or auto-recovered, and release removes the lock only when its token still matches. After the wait window the publisher refuses with a manual-recovery instruction. Each run builds in a private `mkdtemp` scratch beside the destination so renames stay on one filesystem. Missing staging, an actual rename failure, an interrupted `dest → .old` state and a broken frame preserve every payload byte; stale-lock recovery and a held lock with a contending publisher are tested (`proof/install/publish-idempotent.json`).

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
  and rasterises **engine draw-list** output at two positions (`engine-before.png`, `engine-after.png`). Both rasters are
  matched against the **installed** `bitmap/characters/townsperson-villager/south-01.png` at the engine's own actor blit
  positions: 939 opaque pixels, 0 mismatches in each frame; actor y 96→104, screen blit y 32→39 (the state 8 px sampled as 7 px through interpolation/camera), and 3442 changed pixels. A separate registration
  check (`world-before.png`, `world-after.png`) is labelled registration, not an engine screenshot.
- Manifest validation: 320 files, 2 sources (method ai-assisted/procedural), SHA-256 all matching; notice is a payload entry; 0 missing per-cel provenance sources.
- **Archive-family verifier, not the published candidate pack:** all six human roles use a 12 px stride matched to the configured advance. `verify-gait.mjs` identifies the near and far
  boots by their exact base colours (not front/rear screen position) for Destiny, Darren, Pip, Courier, Shopkeeper and
  Villager, and adds the configured advance in runtime order A,C,B,D. Every role has 0.0 px planted spread for near A-C-B
  and far B-D-next A (`proof/gait-anatomy.json`). Side soles no longer touch the cell edge; Courier's ankle sock bands are
  separate (no run wider than 3 px). `proof/gait-roles.png` is the six-role art contact sheet.
- `east-walk-pack-proof.mjs` runs a live engine board with the fixed `media/basic-demo` archive cels/clips over the
  installed actor template; scope is stated in the report as **not the published candidate pack**. It records every
  actual transition (01,02,03,04,01,02,03,04,01), then starts at the next steady A boundary: four 9-tick gaps and four
  12 px actor advances. With the 16 px sprite anchor, the near sole holds world x **99.5** across A-C-B and the far sole
  **123.5** across B-D-next A, both **0.0 px spread**; screen spread is also 0. Every one of 72 checked ticks has a present,
  unclipped, pixel-exact actor blit (`missingBlits 0`, `clippedBlits 0`, `tickPixelMismatches 0`). `test-east-walk.mjs`
  re-runs and asserts the sequence, cadence, actor deltas, absolute world x, tick checks and scope. Root cause of the earlier 3-tick cadence was a duplicate
  harness `animationPhaseRegistration`; the engine already runs its own animation phase. The fixed harness registers
  movement only, and the ANM delay and engine clock agree.
- `east-walk-installed-proof.mjs` installs the current published pack through `planContentInstall` + `verifyContentInstall`
  into a fresh project and captures **Villager and Courier, east and west**. The candidate upper bodies (apron/basket,
  jacket/parcel, head) are preserved; only lower limbs are manually authored at 32 px. East/west clips are 0.15 s;
  north/south remain .12 s. Every trace: **9-tick/12 px**, near/far boot colours tracked with **≤1.4 px spread** at frame
  transitions (near 99.7→99.1→98.3 east and 139.3→139.9→140.7 west; far 124.2→123.6→123.0 east and 114.8→115.4→116.0 west), all 72 checked ticks present, unclipped and pixel-exact. Planting is
  explicitly **transition-sampled, not continuous** across actor microsteps. `verify-candidate-gait-art.mjs` proves west
  is the exact east mirror and boot colours stay off the native cell edges. `proof/candidate-gait-loop.png` is the 4× loop.
- `verify-installed-identity.mjs` installs the verified published pack through the real `createNewProject` boundary and
  then checks all six installed roles: **96 world frames** and **90 battle cells** against the reviewed candidate
  sources (**186 exact hashes**). Each receipt line records the installed path, expected and installed SHA-256, the pack
  manifest's source/method and the installed provenance entry; no `procedural-archive` source is accepted.
  `candidate-cast-alignment-1x.png` is a **native 1×** composite of all fourteen family sources (Hero/Mum preserved and
  the current installed pack bytes for the six published roles); `candidate-cast-alignment-4x.png` is the separate
  labelled enlargement. `candidate-cast-alignment.json` pins every source digest and both output digests, so a stale
  crop fails the freshness check. `proof/visual-regression-comparison.png` records the ee8c2 procedural substitution
  versus Hero/Mum and the reviewed candidate; the substitute pack was reverted.
- `pack-boot.mjs`, run against the **installed** pack, drives ENTER through the stock player command menu until the
  party attacks. `proof/playback/pack/pack-battle-party-fight.png` shows "Villager attacks Golem" with the party fight
  pose; the installed `bitmap/battle/townsperson-villager/fight-01.png` is matched at the engine blit position
  (`dst 216,24`) with 787 opaque pixels and 0 mismatches. `battle-playback.mjs` retains the earlier candidate-source
  action capture; it is not cited as installed-pack evidence.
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

## Special moves are not in this pack

The staging pack's `.tem` files carry no special moves. It ships six roles with held battle poses (three identical
frames per stance), and the Villager has no animated special art; a move there would claim an action the pack does not
contain. The starter archive in `media/basic-demo` binds one real special move each for Pip, Destiny, Shopkeeper and
Courier (#4753); that binding is not part of this provisional pack.

## Still gated

Application to `media/basic-demo` waits for the independent 1x review of `ad057d74e` to pass. The staging tree and
scripts are preparation, not delivery; the PR stays draft and no acceptance/rights claim is made.
