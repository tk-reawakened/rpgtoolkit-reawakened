# Candidate: generic villager front design (proposal for review)

One front-facing design for the generic **villager** townsperson role. A proposal, additive only; Hero/Mum and existing family
art are untouched. No personal identity, ancestry or class is established.

## Design

a generic villager in a simple green dress with a cream apron and a small produce basket; warm, ordinary posture. Normal rounded ears, no horns or tail, no weapon, armour, badge text or crown.

## Scale and call

- `derive-frames.py --tolerance 40 --body-height 55 --cell 32x64`: 55 px body, baseline 62, side margins as listed in
  the derived JSON; `plate-cast.png` compares Hero, Mum and the villager at 1x/8x.
- Session source and prompt are recorded in `provenance.json`; the CLI log has no image-load error. Agent model
  `gpt-6.1-terra`; image backend `gpt-image`; OpenAI Terms of Use, effective 2026-01-01.
- Turnaround, walk and any battle set only after review; no manifest wiring.

## Walk south clip

Four generated poses (`source-walk-south.png`, session `01a2473b…`), derived at 32 px with ≥2 px margins, written as
`candidate-walk-south.anm` (0.12 s per frame; the human walk cadence) and read back. Plate `plate-walk-south.png`.

## Battle stances

Five battle poses in 64×64 cells, re-cropped per source figure run after review (no neighbour fragments or cut edges; wide die poses fitted smaller with ≥1 px margins), written as `candidate-battle-{rest,fight,defend,special,die}.anm` and read back. Plate `plate-battle.png`.

## East/west walk

Four generated facing-right side poses at 32 px (diff 15–112; margins ≥8), east clip and mirrored west clip; plates `plate-walk-east.png`/`plate-walk-west.png`.

## North walk

Four generated rear-view walking poses (diff 18–54), north clip, plate `plate-walk-north.png`.

## Standing-scale walk repair

All four walk directions were re-derived at the idle standing scale (not the earlier 32 px), so the villager no longer shrinks when walking. Frames, clips and plates rebuilt.
