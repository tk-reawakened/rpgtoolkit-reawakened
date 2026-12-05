# Candidate 4: complete hero attack with margins and a continuous proof

One generated four-phase attack for the existing hero, derived to a four-frame battle clip and played on the real stock
battle screen from rest through the hit back to rest. **Additional** art: the supplied sheets have no battle frames; no
supplied Hero frame is replaced, and nothing is wired into the family until independent review passes.

## Phases, margins and body scale (weapon excluded)

| Phase | Body height | Bbox | Margins (L/R) | Planted foot |
| --- | --- | --- | --- | --- |
| supplied rest | 53 px | (19,8)-(44,63) | — | — |
| 1 ready | 52 px | (8,10)-(54,63) | 8 / 9 | column 25 |
| 2 wind-up | 52 px | (21,10)-(57,63) | 21 / 6 | column 25 |
| 3 contact | 50 px | (2,12)-(61,63) | 2 / 2 | column 25 |
| 4 recovery | 53 px | (10,9)-(56,63) | 10 / 7 | column 25 |

Body height is the topmost row at least 6 px wide, so the foil does not count. The contact reach now ends **2 px**
inside the cell while the body keeps battle scale and every phase shares foot column 25 — the blade is not slid and the
body is not shrunk to hide the edge.

## Continuous proof (rest → hit → rest)

`candidate-attack-sequence.mjs` samples the full 640×480 screen every tick, records the phase and the enemy HP, and
asserts:

- the supplied rest cel before the attack, and again after the command box returns;
- phases first appear **1, 2, 3, 4**;
- holds **12, 12, 12, 6** sampled ticks (the fight clip stores 0.2 s per frame; the last phase is cut short by the end
  of the action);
- the **enemy Slime's** HP drops during the attack (tick 58, 30→24 on the engine's action start), with the contact
  cel following it — the stock battle applies damage at the start of the action, not on the contact cel, and the proof
  states that rather than pretending otherwise (the Hero's HP does not change).

Artifacts: `sequence.gif` (full screen; frames captured 4 ticks apart and encoded at 67 ms so playback matches the
60 Hz cadence), `screen-rest-before.png`, `screen-windup.png`,
`screen-contact.png`, `screen-rest-after.png`, `sequence.json` (per-tick phase/HP/mode).

## Call record (precise)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-hero-attack5 -i media/basic-demo/Bitmap/characters/hero/atlas.png -i media/basic-demo/reference/hero-master.png - < media/basic-demo/workbench/people-creatures/proof/candidate-hero-attack4/prompt.txt`
- Prompt: `prompt.txt`; inputs `Bitmap/characters/hero/atlas.png` and `reference/hero-master.png`; output `source.png`
  1254×1254 RGB. All hashes in `provenance.json`.
- Session: `01a246b6-10dd-7680-a58a-f75d407862e0`
- Agent model `gpt-6.1-terra` (Codex CLI agent — not evidence of the image backend version); image backend reported as
  **gpt-image**, exact version not exposed by the CLI.
- Terms: OpenAI Terms of Use, effective 2026-01-01, "Ownership of content" (user owns Output; output may not be unique).

## Derivation

`derive-frames.py --grid 2x2 --pixel-block 8 --body-height 56 --front-foot-x 25 --cell 64x64`: flood-keyed
background, 8×8 block reduction, one shared nearest factor, body-height scaling, front-foot alignment, binary alpha,
baseline row 62. Per-cell records: `phase-1.json`…`phase-4.json`.

## Costume

Reddish-brown boots, green varsity jacket, pale sleeves, dark trousers, belt, horns, pointed ears, arrow-tipped tail.
The chest mark now reads **CS** in the four derived frames (the wider source margin and shorter contact reach gave the
mark room); a side-by-side check against the approved cel is still requested.

## Remaining limits

- Phase 4 holds 6 ticks because the action ends; the clip itself stores 0.2 s for it. If a longer recovery is wanted,
  the battle package's action timing owns it, not the sprite.
- One attack only; no defend/special/die frames.
- #4562 (family style) and #4575 remain; acceptance is not claimed and independent review is required before a batch.
