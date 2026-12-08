# Candidate 2: hero lunging thrust, chunky pixel, battle scale (reference-guided)

One generated battle pose for the existing hero: an **additional** pose (the supplied sheets have no battle frames),
staged on the real stock battle screen. No supplied Hero frame is replaced; nothing here is wired into the family until
independent review passes.

## Call record (precise)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-hero-chunky2 -i media/basic-demo/Bitmap/characters/hero/atlas.png -i media/basic-demo/reference/hero-master.png - < media/basic-demo/workbench/people-creatures/proof/candidate-hero-chunky2/prompt.txt`
- Prompt: `prompt.txt` (SHA-256 in `provenance.json`)
- Inputs: `Bitmap/characters/hero/atlas.png`, `reference/hero-master.png` (hashes in `provenance.json`)
- Output: `source.png`, 1254×1254 RGB (hash, size in `provenance.json`)
- Session: `01a246a4-a83c-72c1-918a-dd9aa7b24690`
- Agent model: `gpt-6.1-terra` — the Codex CLI **agent** model, not evidence of the image backend version.
- Image backend: reported as **gpt-image**; the exact backend version is not exposed by the CLI.

## Derivation

`derive-frames.py --pixel-block 8 --fit-height 58 --cell 64x64`: flood-keyed background, 8×8 block reduction (the
sheet is chunky pixel art), one nearest-neighbour factor, binary alpha, baseline row 62. Record: `fight.json`.
The result is 57 px tall against the rest frame's 55 px, so the body keeps battle scale; width 51 px.

## Proof

- `candidate-tall.mjs` stages the frame as the hero's fight stance on the real stock battle screen, captures the slot
  before the attack, while the candidate is drawn (100% of its opaque pixels matched on screen) and after the stance
  returns to rest: `screen-rest-before-1x.png`, `screen-candidate-1x.png`, `screen-rest-after-1x.png`.
- `plate.png`: 1× row — supplied battle rest, the family's current fight pose, this candidate; 3× row of the same.

## What this fixes and what it does not

- **Fixed:** a readable lunging thrust with weight over the front leg, foil raised steeply so the silhouette fits the
  64 px slot, chunky pixel style and palette matching the supplied art, and body height matching the rest frame.
- **Not fixed:** it is one frame, so the stance does not animate internally (the transition rest → fight → rest is the
  motion shown); and the family-wide style mismatch (#4562) and remaining animation defects (#4575) stand until a
  reviewed set replaces the procedural cast. Acceptance is not claimed.

A two-frame chunky sheet was tried first: the horizontal foil made the shared scale shrink both frames to about 2/3 of
rest height, so it was dropped rather than shipped as the "improved" candidate.
