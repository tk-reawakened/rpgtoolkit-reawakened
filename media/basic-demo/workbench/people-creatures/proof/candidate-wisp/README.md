# Candidate: floating flame wisp (proposal for review)

Design for the **wisp** creature. Additive proposal; existing art untouched.

## Brief and design

- Family brief: a floating flame spirit that flickers, flares and breaks into sparks.
- Soft teardrop flame in warm blue-white/gold, two simple dark eyes, a few spark motes inside the silhouette; floats with
  no feet. No clothes, weapon or text.

## Scale and call

- `derive-frames.py --tolerance 40 --body-height 30 --cell 32x64`, then lifted 8 px for a **visible hover gap** (bottom
  row 54, 8 px above the 62 baseline); a second frame lifted 12 px forms `candidate-hover-south.anm` (2 frames, 0.15 s).
- `plate-compare.png` shows the existing wisp, the candidate and the Hero.
- Session source/prompt in `provenance.json`; no image-load error. Terms: OpenAI Terms of Use, effective 2026-01-01.

## Movement clip

The wisp has no legs; its four-frame hover is its movement animation. `candidate-walk-south.anm` reuses the hover frames
(0.15 s/frame) and is read back, so the wisp has an actual movement clip rather than a static stand.

## Battle stances

Five battle poses in 64×64 cells, re-cropped per source figure run after review (no neighbour fragments or cut edges; wide die poses fitted smaller with ≥1 px margins), written as `candidate-battle-{rest,fight,defend,special,die}.anm` and read back. Plate `plate-battle.png`.

## Directional hover correction

All four directions now have generated four-frame hover cycles (`plate-hover-*.png`), not the earlier two-frame south clip; the README statement matches the bytes.
