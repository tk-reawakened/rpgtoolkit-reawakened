# Candidate: spotted woodland beetle (proposal for review)

One side-view design for the **beetle** creature. A proposal, additive; existing creature art is untouched.

## Brief and design

- Family brief: a spotted woodland beetle with six legs and a charge attack.
- Domed spotted shell (warm brown/red with cream spots), six short legs, small mandibles and two antennae; a low
  charge-ready silhouette. No clothes, weapon, blood or text.

## Scale and call

- `derive-frames.py --tolerance 40 --body-height 18 --cell 32x64`: 18 px tall, 29 wide, margins 1/2; 1-px transparent gaps carved between the six legs for 1x readability. The existing
  procedural beetle is 20 tall and 24 wide; this candidate is smaller to keep clearance.
- `plate-compare.png` shows the existing beetle, the candidate and the Hero.
- Session source/prompt in `provenance.json`; no image-load error. Terms: OpenAI Terms of Use, effective 2026-01-01.
- The design is side-on; south/rear views and the six-legged walk/charge clips follow only after review.

## Walk clip

Four generated side-view walk poses facing right at 17 px; west frames are the mirrored derivation (recorded). Pose diffs 13-60 px; sides >=1 px. ANMs `candidate-walk-east.anm`/`candidate-walk-west.anm` read back (0.15 s/frame). Plates `plate-walk-east.png`/`plate-walk-west.png`.

## Battle stances

Five battle poses in 64×64 cells, re-cropped per source figure run after review (no neighbour fragments or cut edges; wide die poses fitted smaller with ≥1 px margins), written as `candidate-battle-{rest,fight,defend,special,die}.anm` and read back. Plate `plate-battle.png`.

## South/north walk

Generated front and rear four-pose walk sheets at 17 px (diff 9–36; margins ≥7); clips `candidate-walk-south.anm`/`candidate-walk-north.anm`; plates `plate-walk-south.png`/`plate-walk-north.png`.
