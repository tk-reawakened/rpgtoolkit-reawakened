# Candidate: Pip front design, v2 (proposal for review)

One front-facing design exploration for **Pip**, the companion, generated from the supplied Hero and Mum sheets for
style and proportion. A **proposal**, not an accepted or shipped design; nothing is wired into the family or a project.

## What is established and what is not

- **Established:** Pip is an upbeat rival-school alumnus who finds the theft embarrassing, knows Darren, joins before the
  boss with a healing/support role, and uses they/them dialogue.
- **Not established:** Pip's appearance, ancestry and class. The design asserts none of them: no horns, tail or
  emphasised pointed ears, no class robe or weapon. Role cues only: a warm orange rival-school jacket with a plain
  shield patch (no invented school name), cream sleeves, dark trousers, brown boots, and **one large potion bottle** with
  a strong outline and green liquid at the hip as the support/healing cue.

## Final call record (v2)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-pip2 -i media/basic-demo/Bitmap/characters/hero/atlas.png -i media/basic-demo/Bitmap/characters/mum/atlas.png - < media/basic-demo/workbench/people-creatures/proof/candidate-pip/prompt-v2.txt`
- Prompt `prompt-v2.txt`; inputs Hero and Mum atlases; output `source-v2.png` 1210×1300 RGB.
- Session `01a246ce-a06d-7332-9add-134cde414816`.
- Agent model `gpt-6.1-terra` (Codex CLI agent — not evidence of the image backend version); image backend reported as
  **gpt-image**, exact version not exposed by the CLI.
- Terms: OpenAI Terms of Use, effective 2026-01-01, "Ownership of content" (user owns Output; output may not be unique).
  No ownership or clearance beyond that evidence is claimed.

## Final derivation

`derive-frames.py --body-height 55 --cell 32x64` on `source-v2.png`: flood-keyed background, premultiplied Lanczos to a
**55 px body** matching Hero and Mum, binary alpha, baseline row 62. Bbox `(4,8)-(27,63)`, margins 4 px left / 4 px
right, no stray pure-white pixels. Head is about one third of body height; legs are short, as in the cast.

`plate-v2.png` shows Hero, Mum and Pip at **1× and 8×**.

## Turnaround: side and rear (accepted as draft reference)

Two additional views generated in one **prompt-guided** call (`prompt-turnaround.txt`, session `01a246d3…`, output
`source-turnaround.png`; the CLI did not load the specified reference images — see the reference-load note below).
Derived `pip-west-32x64.png` and `pip-north-32x64.png` at body 55 px:

- **West (left profile, facing screen-left):** the near hip carries the flask.
- **North (rear):** the same flask appears on the viewer's left.
- **Hip rule:** the flask stays on the character's left hip and is never mirrored. Green-pixel centroids: south 21.1
  (viewer's right), west 13.2 (near hip), north 9.9 (viewer's left) on the 32 px cell.
- `plate-turnaround.png` (three views at 1x/8x) and `plate-cast-turnaround.png` (Hero, Mum, then the three views at
  1x/8x) are the review surfaces. Proportions, palette and edges follow v2; the side/rear feet share baseline row 62.

Only after this turnaround is independently reviewed should walk and support poses be derived. `#4660` tracks the
proportion/edge review. The cels were re-derived from the committed `source-turnaround.png` with `--crop` halves, so each
JSON records the committed source and crop; the outputs are byte-identical to the earlier `/tmp`-cropped derivation.

## East profile (separately drawn)

`pip-east-32x64.png` faces screen-right from its own reference-guided generation (`prompt-east.txt`, session
`01a246da…`, `source-east.png`; log shows no image-load errors), not a mirror of the west cel. The flask stays on the
character's left hip, which is the far side here and fully occluded: the derived cel contains **zero** green flask
pixels, and nothing is drawn on the near right hip. `plate-four-view.png` shows south, west, east and north at 1x/8x
with the flask side consistent.

**Reference-load note (turnaround):** the CLI log for session `01a246d3…` records `unable to read referenced image` for
the relative `source-v2.png` input, so that turnaround is **prompt-guided**, not reference-verified; the written costume
and proportion description carried the design. The accepted art is unchanged; later slices pass absolute input paths and
check the log before recording references.

**Age note:** the historical prompt text (`prompt-turnaround.txt`) says "young childlike companion". That text is not
edited. Age was not a design decision for this proposal, and no age is asserted by the design or this record. Future
generation prompts use "chibi proportions" and no age wording.

## Superseded v1 (evidence only)

`prompt.txt`, `source.png`, session `01a246be…`, derived at 53 px: the head read smaller, the legs longer and the
satchel/potion cluster collapsed into spots at 1× (#4660, #4661). Kept for comparison; not the candidate.

## Walk/support slice (footfalls accepted as draft extension; passing poses and support sequence under review)

- **East** (above) is separately drawn and reference-guided; the far flask is fully occluded.
- **Walk cycle (A, C, B, D):** contact A/B and passing C/D were both regenerated with a torso-centred prompt, then
  derived with `--front-foot-x` so each contact/passing pair shares the planted sole's left edge (A/C at x 16, B/D at
  x 10). At the project walk delay (0.15 s): baseline row 62 and head top row 8 in all four frames; sole left-edge
  slide A->C and B->D is **0 px**; the right sole edge differs by 1 px because the boot silhouettes differ. Measured
  head-centre motion over the whole loop, including D->A: A->C **1.15 px**, C->B **0.03 px**, B->D **0.31 px**,
  D->A **0.81 px**; full-cycle maximum **1.15 px**; opaque-centroid drift 2.04 px. These are measurements, not a
  perfectly rigid-body claim (`walk-cadence.json`). Playback is proven two ways: the candidate-walk ANM round-trips
  through the project writer/reader with 4 frames at a 0.15 s delay, and `plate-walk-cadence.gif` verifies 4 frames at
  150 ms each (`cadence-playback.json`). `plate-walk-cycle.png` (1x/8x) is the still review surface. Shading remains
  softer than the supplied cast; no exact finish match is claimed. Flask stays on the character's left hip throughout.
- **Support (reach, draw, offer):** the bottle starts on the left hip (`pip-support-r`: green centroid x 19.9), crosses
  to the right hand at the waist (`pip-support-d`: x 12.8), then is offered forward (`pip-support`: x 9.2).
  `plate-support-sequence.png` shows the three poses at 1x/8x. The motion is a draw across the body, not a teleport.
- **Battle healing is engine-owned, not sprite-owned.** The support animation is a visual cue only. Actual battle
  healing was exercised separately in the real battle VM (`battle-ai.test.ts`, `battle-actions.test.ts`,
  `battle-api.test.ts`) with `node --test --test-name-pattern="heal" ...` -> 3 passed, 0 failed: a healing special
  targets a living ally and restores HP (stopping at max), and `givehp` applies the damage/heal transition. No starter
  Pip-specific battle ability exists yet, so this record claims only engine healing. The ability belongs to story 33.10
  (#4388, "distinct attack/healing specials"), where the acceptance and proof are recorded; #4382 does not claim it.
- Both sources were reference-guided with absolute input paths; their logs record no image-load errors.

Review both footfalls at 1x before the full walk set is derived. Hero and Mum stay untouched; no family/manifest
wiring until acceptance.

## In-game moving proof (real compositor, 1x)

`moving-walk-proof.mjs` composes the stock example village board through `composeBoard` and `rasterize` at 320x240 and
moves the actor **south along Y** with the camera following it (camera y 64 -> 106). Frame selection is driven by the
candidate walk clip: `readAnimation(candidate-walk-south.anm)` supplies four frames and the 0.15 s delay, and
`frameAt()` picks the cel for each step (9 ticks per frame). Eight frames cover two cycles.

- `moving/moving-game.gif` is the 1x playback; `moving-game-2x.gif` is a 2x review copy.
- **Isolated pose proof:** `moving/pose-strip.png` (A/C/B/D) and `pose-isolated.gif` are rendered through the same
  compositor with no terrain, on a magenta field keyed to transparency, then shown on a checkerboard. Pose changes are
  compared there, not through the moving background.
- Checks (`moving/moving-proof.json`): 167 sampled terrain points change between frames 0 and 2 with the Y camera
  scroll; 945 sprite pixels change A->C in the isolated pose frames; the sprite stays at screen x 160-191, y 63-126.
- **Limitation:** the camera and actor motion are scripted in the proof; this is not a playable actor or a gameplay
  claim. The board is the stock example village, and the harness is a proof script.
- This proves the cels in a moving, scrolling game composition with the real engine, **not** a Demo scene or a story
  acceptance: the board is the stock example village, and the harness is a proof script.

## Next (only after independent review of this slice)

Build the full walk set and the remaining support poses, one reviewed slice at a time.
