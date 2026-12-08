# Candidate: grey-blue woodland wolf (proposal for review)

Side-view design for the **wolf** creature. Additive proposal; existing art untouched.

## Brief and design

- Family brief: a grey-blue quadruped wolf with a bite attack and a howl for its special.
- Grey-blue fur, lighter chest/muzzle, alert pointed ears, bushy tail, low prowling stance; mouth closed, no blood or teeth
  display. No clothes, weapon or text.

## Scale and call

- Redrawn front/three-quarter compact wolf (session `01a2472c…`) to match the family scale; `--body-height 26` gives
  **26 px tall, 29 wide**, margins 1/2 — much closer to the existing 33 px wolf than the earlier 14 px side view, which
  is kept as `wolf-front-32x64-superseded.png`.
- The tail still approaches the cell edge; a small trim/redraw is pending review.
- `plate-compare.png` shows the existing wolf, the compact candidate and the Hero.
- Session source/prompt in `provenance.json`; no image-load error. Terms: OpenAI Terms of Use, effective 2026-01-01.

## Walk clip

Four generated side-view trot poses facing right at the 26 px design scale; west frames mirrored (recorded). Pose diffs 16-116 px; sides >=1 px. ANMs `candidate-walk-east.anm`/`candidate-walk-west.anm` read back (0.15 s/frame). Plates `plate-walk-east.png`/`plate-walk-west.png`.

## Battle stances

Five battle poses in 64×64 cells, re-cropped per source figure run after review (no neighbour fragments or cut edges; wide die poses fitted smaller with ≥1 px margins), written as `candidate-battle-{rest,fight,defend,special,die}.anm` and read back. Plate `plate-battle.png`.

## South/north walk

Generated front and rear four-pose walk sheets at the 26 px design scale (diff 13–73; margins ≥4); clips `candidate-walk-south.anm`/`candidate-walk-north.anm`; plates.
