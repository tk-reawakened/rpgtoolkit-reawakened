# Candidate: generic shopkeeper front design (proposal for review)

One front-facing design for the generic **shop/inn keeper** role. A proposal, additive only; Hero/Mum and the existing
family art are untouched.

## Brief

- The contract asks for three generic townspeople; this role has no established identity, ancestry or class. Only role
  cues are used: a warm welcome, a simple work apron over a muted green shirt, rolled sleeves, and a plain household
  broom. No weapon, armour, text or badge.

## Design and scale

- Chibi shopkeeper with a warm smile, brown hair, cream apron with a pocket and tie, green shirt, dark shorts and brown
  shoes; the broom is held upright.
- `derive-frames.py --tolerance 40 --body-height 55 --cell 32x64`: 54 px body, baseline 62, bbox (2,8)-(28,62), side
  margins 2/3; the broom fits inside the cell.
- `plate-cast.png` (also copied to `candidate-cast-fronts.png`) compares Hero, Mum, Pip, Destiny, Darren and the
  shopkeeper at 1x/8x.

## Call record

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-shopkeeper -i <hero atlas> -i <mum atlas> -i <Destiny source-front.png> - < prompt-front.txt`
- Session `01a2471e-9018-71f0-bd15-c0ab42071ec7`; no `unable to read referenced image` in the log.
- Prompt `prompt-front.txt`; output `source-front.png` 1024×1536 RGB.
- Agent model `gpt-6.1-terra`; image backend reported as `gpt-image` (version not exposed).
- Terms: OpenAI Terms of Use, effective 2026-01-01 ("Ownership of content"). No clearance beyond that is claimed.

## Turnaround and idles

- Session `01a24733…` (turnaround): west/east/north at 32x64, margins 3/3; the rear shows **short hair, apron ties and the
  broom**, clearly distinct from the villager candidate's long ponytail and basket. `plate-directions.png` at 1x/8x.
- Idle ANMs `candidate-idle-{west,east,north}.anm` (1 frame, 0.15 s) written and read back
  (`shopkeeper-directions.json`).

## Next

Turnaround, walk and any battle set only after design review. No manifest/`Misc/` wiring.
