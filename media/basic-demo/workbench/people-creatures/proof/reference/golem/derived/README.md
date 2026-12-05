# Candidate: small mossy stone golem (proposal for review)

Design for the **small golem** creature. Additive proposal; existing art untouched.

## Brief and design

- Family brief: a mossy stone figure that collapses into rubble.
- Compact chibi golem of rounded grey stones with moss patches on the shoulders/head, two warm glowing eyes, short heavy
  arms and legs; no weapon, clothes, armour or text.

## Scale and call

- `derive-frames.py --tolerance 40 --body-height 28 --cell 32x64`: 28 px tall, 28 wide, margins 2/2. Existing procedural
  golem is 34 tall/30 wide.
- `plate-compare.png` shows the existing golem, the candidate and the Hero.
- Session source/prompt in `provenance.json`; no image-load error. Terms: OpenAI Terms of Use, effective 2026-01-01.

## Walk clip

Four generated side-view poses facing right at 30 px (contacts differ 148+ px); west frames are the mirrored derivation. ANMs read back; plates `plate-walk-east.png`/`plate-walk-west.png`.

## Battle stances

Five battle poses in 64×64 cells, re-cropped per source figure run after review (no neighbour fragments or cut edges; wide die poses fitted smaller with ≥1 px margins), written as `candidate-battle-{rest,fight,defend,special,die}.anm` and read back. Plate `plate-battle.png`.

## South/north walk

Generated front and rear four-pose walk sheets at 30 px; clips `candidate-walk-south.anm`/`candidate-walk-north.anm`; plates.
