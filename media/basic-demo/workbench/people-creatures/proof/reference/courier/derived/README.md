# Candidate: generic courier front design (proposal for review)

One front-facing design for the generic **courier** townsperson role. A proposal, additive only; Hero/Mum and existing family
art are untouched. No personal identity, ancestry or class is established.

## Design

a generic courier with a practical mustard-yellow jacket, dark trousers, brown boots and one large canvas backpack with a tied parcel; one hand on the strap. Normal rounded ears, no horns or tail, no weapon, armour, badge text or crown.

## Scale and call

- `derive-frames.py --tolerance 40 --body-height 55 --cell 32x64`: 55 px body, baseline 62, side margins as listed in
  the derived JSON; `plate-cast.png` compares Hero, Mum and the courier at 1x/8x.
- Session source and prompt are recorded in `provenance.json`; the CLI log has no image-load error. Agent model
  `gpt-6.1-terra`; image backend `gpt-image`; OpenAI Terms of Use, effective 2026-01-01.
- Turnaround, walk and any battle set only after review; no manifest wiring.

## Walk south clip

Four generated front walk poses (session `01a2473c-b126…`), derived at 32 px, written as `candidate-walk-south.anm` (0.12 s/frame) and read back. Plate `plate-walk-south.png`.

## Battle stances

Five battle poses in 64×64 cells, re-cropped per source figure run after review (no neighbour fragments or cut edges; wide die poses fitted smaller with ≥1 px margins), written as `candidate-battle-{rest,fight,defend,special,die}.anm` and read back. Plate `plate-battle.png`.

## East/west walk

Four generated facing-right side poses (diff 11–125), east clip and mirrored west clip; plates `plate-walk-east.png`/`plate-walk-west.png`.

## North walk

Four generated rear-view walking poses, north clip, plate `plate-walk-north.png`.

## Mustard authority and standing scale

The idle courier (mustard-yellow jacket, large brown parcel backpack) is the authority. Walks and battle were regenerated to keep that outfit and prop, at the idle standing scale (55 px; the side walk fits at 55 px with 2 px margins). The earlier blue-coat/hip-satchel blue battle art is superseded. Battle figures were re-cropped per source figure run.
