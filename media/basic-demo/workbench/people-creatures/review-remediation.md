# Review remediation map (54e7f5f39)

Independent review by `CharacterVisualReview` rejected the static candidate set at `54e7f5f39`. This map tracks each
finding to its fix and evidence. Everything below is candidate/workbench evidence; no family pack has been changed and
no acceptance is claimed.

| Review finding | Tracked as | Change | Evidence | State |
| --- | --- | --- | --- | --- |
| Battle cels contain neighbour fragments and cut edges: courier defend (neighbour + left cut), courier special/die hard edges; villager fight/defend/special fragments and die cut; golem defend and wolf special slices | [#4684](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4684) | Each source figure is cropped from its own column run (gap detection, not equal fifths); wide die poses fitted at 24 px (humans/wolf) so no edge is cut; plates and provenance rebuilt | `candidate-*/plate-battle-1x.png`, `candidate-*/plate-battle.png`, `candidate-*/provenance.json` | fixed in branch, pending re-review |
| Villager/courier walks drop 55 px idle to 32 px; courier swaps mustard jacket + parcel backpack for blue + hip satchel | [#4685](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4685) | All walks re-derived at 55 px idle scale; courier side walk regenerated compact at 55 px; courier walks and battle regenerated in the authoritative mustard jacket with the large parcel backpack | `candidate-villager/plate-walk-*-1x.png`, `candidate-courier/plate-walk-*-1x.png`, `candidate-courier/plate-battle-1x.png` | fixed in branch, pending re-review |
| Destiny east C coat-hem shelf and west C kinked trailing leg | [#4670](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4670) | East C, east D and west C redrawn as clean full silhouettes; then review found repeated support leg/palette flicker, fixed in [#4687](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4687) by making C rear-planted and D front-planted and palette-mapping both to A/B | `candidate-destiny/plate-walk-east-1x.png`, `plate-walk-west-1x.png`; `gait-verification.json` records the support-leg caveat | fixed in branch, pending re-review |
| Destiny east C/D same-looking support leg and lighter palette than A/B | [#4687](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4687) | East C rear-planted/front knee raised; east D front-planted/rear knee raised; both palette-mapped to A/B; 1x plate rebuilt | `candidate-destiny/plate-walk-east-1x.png`, `provenance.json` | fixed in branch, pending re-review |
| Wisp only south animated; south clip has two frames while README claims four; no directional hover | [#4686](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4686) | Four-frame hover cycles generated for south/east/west/north, lifted 8 px; four-frame ANMs read back; README corrected | `candidate-wisp/plate-hover-*-1x.png`, `candidate-wisp/candidate-walk-*.anm`, `candidate-wisp/provenance.json` | fixed in branch, pending re-review |
| Playback proof only Rest + early battle frames; a fighter may be absent in a still; script accepted any nonblack surface/4 requests; command emitted RGBA | [#4688](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4688) | Script writes PNGs itself, asserts villager/golem rest+fight ANM requests, labels Rest/enemy turn; world proof loads atlases + walk clip | `proof/playback/README.md`, `world-pack-proof.mjs`, reports | fixed in branch, pending re-review |
| Staged pack packed A,B,C,D by filename while reviewed ANMs play A,C,B,D; idle used the first walk pose | [#4694](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4694) | Builder stages from each reviewed ANM order/delay and from idle ANMs/standing cels; exact verifier checks 24 walks / 24 idles / 30 battles | `verify-staging.mjs`, `proof/staging/staging-verify.json` | fixed in branch, pending re-review |

## Real stock battle playback

Coverage is **Rest rendering at the battle opening plus an enemy turn**, not a specific action-stance frame; battle-038 shows an enemy turn with the golem absent; no action frame is claimed. `battle-playback.mjs` boots the engine with the real `stock_battle` package, a party member whose character stances are
the committed villager battle ANMs, and an enemy whose `.ene` stances are the committed golem battle ANMs. The engine
requests the candidate ANMs and their PNGs and the stock package draws them. Scenes are captured from the engine's own
surface pixels (`playback-report.json`, `battle-scenes.png`, `battle-*.png`). No workbench single-PNG is used as the
playback evidence.

Command: `node media/basic-demo/workbench/people-creatures/battle-playback.mjs`

## Integration status

Not integrated. The family packs and `manifests/people-creatures.json` remain untouched at this revision; integration
awaits a passing independent 1x review of this repaired set.
| Shared library pack was only a private staging manifest; generator would not discover it and atlas maps were dropped | [#4696](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4696) | `publish-library.mjs` writes `content/library/people-creatures/pack.json` matching the accepted provider header (schemaVersion 1, kind library, version 1.0.0, files implicit under files/), notice as a payload entry, maps and per-cel provenance | `content/library/people-creatures/pack.json`, `pack.sha256` | fixed in branch, pending review |
| Verifier missed idle delays and battle frame counts/delay; editor proof did not resolve references | [#4697](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4697) | Staging verifier checks idle/battle delays and exactly 3 held battle frames; editor proof resolves frame images, clip refs and atlas maps | `verify-staging.mjs`, `editor-pack-proof.mjs`, reports | fixed in branch, pending review |
| Pack provenance grouped by extension instead of per-cel prompt/input/derivation | [#4698](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4698) | Per-file provenance now names candidateSource/candidateAnm, prompt and derivation; rights are provisional-generated | `content/library/people-creatures/pack.json` | fixed in branch, pending review |
| Publisher reruns duplicate provenance; atlas provenance inferred prompts not actual cels | [#4701](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4701) | Publisher cleans dest before rebuild; idempotency test runs twice with identical hash/parser/generator; atlas inputs list actual five battle cels/four walk ANMs with SHA-256 | `test-publish-idempotent.mjs`, `proof/install/publish-idempotent.json`, `pack.json` provenance | fixed in branch, pending review |
