# Stock-battle playback evidence

Command (reproducible PNG export, no external conversion):

`node media/basic-demo/workbench/people-creatures/battle-playback.mjs`

The script boots the real engine with the real `stock_battle` package and the committed Villager battle ANMs as the
party stances and Golem battle ANMs as the enemy stances. It writes the committed PNGs itself from the engine surface
and records every requested asset in `playback-report.json`.

**What this proves, honestly:** the Villager **Rest** and Golem **Rest** cels render in the stock battle screen
(`battle-018.png`), followed by early battle frames. It does **not** prove a specific action/special frame; the report and
scenes are labelled accordingly, and absent fighters in a still are not treated as stance evidence. The script asserts that the villager and
golem rest and fight ANMs are requested and that a rendered scene exists, but it does not infer stance content from a
nonblack surface.

`pack/` holds the same proof booted from the staged runtime family pack (`.tem`, `.ene`, 3-frame battle clips and
atlases); it is staging evidence, not delivery.
