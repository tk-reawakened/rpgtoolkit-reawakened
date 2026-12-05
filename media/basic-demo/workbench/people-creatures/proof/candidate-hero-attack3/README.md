> Superseded by `../candidate-hero-attack4/` (margins, continuous sequence, CS legibility). Kept for history.

# Candidate 3: complete hero attack, four phases (reference-guided, additional poses)

One generated four-phase attack for the existing hero, derived to a four-frame battle clip and played on the real stock
battle screen. **Additional** art: the supplied sheets have no battle frames; no supplied Hero frame is replaced, and
nothing is wired into the family until independent review passes.

## Phases and measurements (body height excludes the weapon)

| Phase | Body height | Bbox | Planted front foot |
| --- | --- | --- | --- |
| supplied rest (reference) | 53 px | (19,8)-(44,63) | — |
| 1 ready | 53 px | (3,6)-(50,63) | column 18 |
| 2 wind-up | 53 px | (11,7)-(50,63) | column 18 |
| 3 contact | 52 px | (0,8)-(54,63) | column 18 |
| 4 recovery | 53 px | (5,7)-(53,63) | column 18 |

Body height is measured as the topmost row at least 6 px wide (so the raised foil does not count). Head-to-body
proportion matches the supplied chibi cel; the front foot is aligned to column 18 in every phase, so the plant cannot
slide across the sequence.

## Call record (precise)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-hero-attack3 -i media/basic-demo/Bitmap/characters/hero/atlas.png -i media/basic-demo/reference/hero-master.png - < media/basic-demo/workbench/people-creatures/proof/candidate-hero-attack3/prompt.txt`
- Prompt: `prompt.txt` (SHA-256 in `provenance.json`)
- Inputs: `Bitmap/characters/hero/atlas.png`, `reference/hero-master.png` (hashes in `provenance.json`)
- Output: `source.png`, 1254×1254 RGB (hash, size in `provenance.json`)
- Session: `01a246ae-25b9-7c13-befd-7cd35110a96e`
- Agent model: `gpt-6.1-terra` — the Codex CLI **agent** model, not evidence of the image backend version.
- Image backend: reported as **gpt-image**; the exact backend version is not exposed by the CLI.
- Terms: OpenAI Terms of Use, effective 2026-01-01, "Ownership of content" (user owns Output; output may not be unique).

## Derivation

`derive-frames.py --grid 2x2 --pixel-block 8 --body-height 56 --front-foot-x 18 --cell 64x64`: flood-keyed
background, 8×8 block reduction, one shared nearest factor across the sheet, body-height scaling (weapon excluded),
front-foot alignment, binary alpha, baseline row 62. Per-cell records: `phase-1.json`…`phase-4.json`.

## Proof in the real battle

`candidate-attack.mjs` builds a four-frame fight clip, stages it as the hero's fight stance, plays the turn and checks
each phase against the rendered slot: all four matched **100%**, first appearing in order **1, 2, 3, 4**, with the
planted front foot at **column 18 in all four**. Captures: `screen-rest-1x.png`, `screen-phase-1..4-1x.png`;
`plate.png` shows the four phases at 1× and 3×.

## Known limits

- **Blade at the cell edge.** The contact blade reaches column 0 of the 64 px picture, so its tip ends at the cell
  boundary. The body keeps battle scale; shortening the pose or shrinking the body were the alternatives.
- **CS mark legibility.** The source shows the CS chest mark, but at 32-53 px it can read as a single C; it needs a
  side-by-side review against the approved cel.
- **One sequence, not a full moveset.** This is one attack; no defend/special/die frames are produced.
- Acceptance is not claimed: #4562 (style) and #4575 remain, and this needs independent review before any batch.
