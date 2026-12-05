# Review remediation map (54e7f5f39)

Independent review by `CharacterVisualReview` rejected the static candidate set at `54e7f5f39`. This map tracks each
finding to its fix and evidence. Everything below is candidate/workbench evidence; no family pack has been changed and
no acceptance is claimed.

| Review finding | Tracked as | Change | Evidence | State |
| --- | --- | --- | --- | --- |
| Battle cels contain neighbour fragments and cut edges: courier defend (neighbour + left cut), courier special/die hard edges; villager fight/defend/special fragments and die cut; golem defend and wolf special slices | [#4684](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4684) | Each source figure is cropped from its own column run (gap detection, not equal fifths); wide die poses fitted at 24 px (humans/wolf) so no edge is cut; plates and provenance rebuilt | `candidate-*/plate-battle-1x.png`, `candidate-*/plate-battle.png`, `candidate-*/provenance.json` | fixed in branch, pending re-review |
| Villager/courier walks drop 55 px idle to 32 px; courier swaps mustard jacket + parcel backpack for blue + hip satchel | [#4685](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4685) | All walks re-derived at 55 px idle scale; courier side walk regenerated compact at 55 px; courier walks and battle regenerated in the authoritative mustard jacket with the large parcel backpack | `candidate-villager/plate-walk-*-1x.png`, `candidate-courier/plate-walk-*-1x.png`, `candidate-courier/plate-battle-1x.png` | fixed in branch, pending re-review |
| Destiny east C coat-hem shelf and west C kinked trailing leg | [#4670](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4670) | East C, east D and west C redrawn as clean full silhouettes (planted rear boot connected through shin and hem), then placed so the tuned contact points stay at 10 / 16 / 13 | `candidate-destiny/plate-walk-east-1x.png`, `candidate-destiny/plate-walk-west-1x.png`, `gait-verification.json` (0/0, −1/0 slides) | fixed in branch, pending re-review |
| Wisp only south animated; south clip has two frames while README claims four; no directional hover | [#4686](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4686) | Four-frame hover cycles generated for south/east/west/north, lifted 8 px; four-frame ANMs read back; README corrected | `candidate-wisp/plate-hover-*-1x.png`, `candidate-wisp/candidate-walk-*.anm`, `candidate-wisp/provenance.json` | fixed in branch, pending re-review |

## Real stock battle playback

`battle-playback.mjs` boots the engine with the real `stock_battle` package, a party member whose character stances are
the committed villager battle ANMs, and an enemy whose `.ene` stances are the committed golem battle ANMs. The engine
requests the candidate ANMs and their PNGs and the stock package draws them. Scenes are captured from the engine's own
surface pixels (`playback-report.json`, `battle-scenes.png`, `battle-*.png`). No workbench single-PNG is used as the
playback evidence.

Command: `node media/basic-demo/workbench/people-creatures/battle-playback.mjs`

## Integration status

Not integrated. The family packs and `manifests/people-creatures.json` remain untouched at this revision; integration
awaits a passing independent 1x review of this repaired set.
