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
