# Candidate: woodland bat design (proposal for review)

One front design for the **bat** creature. A proposal, additive; existing creature art is untouched.

## Brief

- Family brief: the bat hangs a short way above the ground and flaps its wings in four steps. This still shows a
  readable flap pose with the membrane spread; the four-step clip remains future work.
- A compact chibi bat: muted purple-brown fur, lighter wing membranes, rounded ears, simple dark eyes, tiny feet. No
  fangs, blood, clothes or props.

## Scale

- `derive-frames.py --tolerance 40 --body-height 18 --cell 32x64`: after removing the detached ground-shadow component,
  bbox (2,45)-(29,58), **14 px tall, 28 wide**, margins 2/2. The existing procedural bat is 27 tall and touches the cell
  edge; this candidate is smaller and fully inside the cell.
- `plate-compare.png` shows the existing bat, the candidate and the Hero for scale.

## Call record

- Session `01a2471e-fbb1-7040-be19-436f64a2487b`; prompt `prompt-front.txt`; source `source-front.png` 1199×1312.
- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-bat -i <hero atlas> -i <bat atlas> - < prompt-front.txt`; the log
  has no image-load error.
- Agent model `gpt-6.1-terra`; image backend `gpt-image` (version not exposed). Terms: OpenAI Terms of Use, effective
  2026-01-01 ("Ownership of content"); no clearance beyond that.

## Next

Four-step flap/world clips, directional views and battle stances only after review; no manifest wiring.
