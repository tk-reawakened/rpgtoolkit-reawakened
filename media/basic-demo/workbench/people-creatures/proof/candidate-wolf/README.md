# Candidate: grey-blue woodland wolf (proposal for review)

Side-view design for the **wolf** creature. Additive proposal; existing art untouched.

## Brief and design

- Family brief: a grey-blue quadruped wolf with a bite attack and a howl for its special.
- Grey-blue fur, lighter chest/muzzle, alert pointed ears, bushy tail, low prowling stance; mouth closed, no blood or teeth
  display. No clothes, weapon or text.

## Scale and call

- `derive-frames.py --tolerance 40 --body-height 14 --cell 32x64`: 14 px tall, 26 wide, margins 3/3. The generated
  side-view silhouette is long, so it is much smaller than the existing 33 px procedural wolf; a south/rear redraw at
  family scale is future work, not claimed here.
- `plate-compare.png` shows the existing wolf, the candidate and the Hero.
- Session source/prompt in `provenance.json`; no image-load error. Terms: OpenAI Terms of Use, effective 2026-01-01.
