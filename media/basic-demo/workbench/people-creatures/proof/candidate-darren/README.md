# Candidate: Darren front design (proposal for review)

One front-facing design exploration for **Darren**, the rival-school boss. A **proposal**, not an accepted or shipped
design; additive only. Hero/Mum and the existing family files are untouched; no manifest or `Misc/` wiring.

## Source-confirmed brief

- `starter-game-concept.md:55`: "The boss: working name **Darren**, a rival-school alumnus styling himself **Lord
  Slightly Inconvenient, Regional Manager of Darkness**. Magnificent cape, questionable grievance, stolen mascot."
- `starter-game-concept.md:278`: "At the rival clubhouse: an enormous shadow, thunder, **a magnificent cape**, and a
  completely overblown introduction. Beneath the title, this is Darren from the rival school."
- `starter-game-concept.md:315`: Destiny warns "don't let him expense the cape".
- Issue **#4574** records that the current procedural Darren has no cape; this candidate is designed with the cape and
  is additive evidence only, not a replacement of existing art.
- **Not established:** species, ancestry, class or age. The "Lord" styling is his own joke; the design asserts no
  real aristocracy, species or class. Only visible features are described below; no species is named.

## Design

A chibi figure with rounded ears and no visible horns or tail (species not established), dark auburn hair, a dark
plum/burgundy **magnificent cape**
with a high gold-trimmed collar hanging behind the body, a charcoal rival-school blazer with a plain blank crest, a
cream shirt and dark tie, dark trousers and polished brown shoes. Confident, slightly smug stance, arms at rest. No
weapon, armour, crown, robe or text. The cape silhouette is kept close to the shoulders so the 32x64 cell keeps clear
margins.

## Call record (v2, final)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-darren2 -i <hero atlas> -i <mum atlas> -i <Pip source-v2.png> -i <Destiny source-front.png> - < prompt-front.txt`
- Session `01a246f3-622c-7f33-a00e-11d4a7a5fa64`; no `unable to read referenced image` in the log.
- Prompt `prompt-front.txt`; output `source-front.png` 1210×1300 RGB.
- Agent model `gpt-6.1-terra`; image backend reported as `gpt-image` (version not exposed).
- Terms: OpenAI Terms of Use, effective 2026-01-01 ("Ownership of content"). No clearance beyond that is claimed.

## Derivation

`derive-frames.py --tolerance 40 --body-height 55 --cell 32x64`: flood key, premultiplied Lanczos to a 55 px body,
binary alpha, baseline row 62. Bbox `(4,8)-(27,63)`, clear side margins, no edge contact.

`plate-cast.png` compares Hero, Mum, Pip, Destiny and Darren at **1× and 8×**. Finish is softer than the supplied cast;
no exact match is claimed.

## Superseded v1 (evidence only)

`prompt-front-v1.txt`, `source-front-v1.png`, session `01a246f2…`: the cape spanned the full 32 px cell and clipped
under `check-frames.py`. The historical prompt is unchanged; v2 narrows the cape behind the shoulders.

## Turnaround and idle ANMs

- Session `01a24709-bce4-7d82-af4f-f740da2d2a8b` (`prompt-turnaround.txt`, `source-turnaround.png`): west (facing
  left), east (facing right) and north (rear) cels at 32x64, body ~55, baseline 62, margins 5/5/6. The **high collar and
  cape silhouette** read in both profiles and the rear view, per the review constraint.
- Runtime idles: `candidate-idle-west.anm`, `candidate-idle-east.anm`, `candidate-idle-north.anm` (1 frame, 0.15 s),
  written with the project writer and read back (`darren-directions.json`). `plate-directions.png` at 1x/8x.
- Battle stances and walk cycles are the next slices (below).

## Combat playback proof

`workbench/people-creatures/battle-candidate-proof.mjs` boots the **stock battle package** with the **committed
candidate ANMs** installed (only the image paths are rebased; frames/order/delay preserved) and captures a real fight.
Darren's rest, fight and die cels match **1.0** of opaque pixels at enemy slot (40,40) (fight frame 71, die frame 1133);
zero diagnostics. Defend and special are **not exercised** by this enemy-AI fight and are not claimed; the proof labels
that explicitly. Screenshots: `proof/combat/darren-{rest,fight,die}.png`; `combat-proof.json`.

## Battle stances (right-facing, stock orientation)

- Session `01a2470e…` (`prompt-battle.txt`, `source-battle.png`): five **right-facing** poses (enemy toward the party,
  matching the stock battle orientation) at 64x64: rest, fight, defend, special, die. Cape/high collar read in each.
- Precise per-figure crops (detected column gaps); body 59-60 px standing, 20 px fall; baseline 62; `plate-battle.png`.
- One-frame ANMs `candidate-{rest,fight,defend,special,die}.anm` with the stock delays (0.35/0.12/0.25/0.2/0.3), written
  and read back (`darren-battle.json`).

## East and west walks

### Opposite-leg redraw (review)

Sessions `01a24722…` (east) and `01a24723…` (west): the second contact and pass were redrawn again with explicit
**far-leg-leading shading** (far leg darker, near leg lighter) after review still read both contacts as the foreground
leg. B/D cels, ANMs, plates and cadence GIFs rebuilt. Re-review of the actual planting is pending; #4670 remains open and
no fixed-slide claim is made.

### Original four-pose sheets

- Sessions `01a24714…` (east) and `01a24715…` (west), `prompt-walk-{east,west}.txt` / `source-walk-*`: four poses each
  at 32x64, body ~55, baseline 62, 0.15 s ANMs `candidate-walk-{east,west}.anm` read back (`darren-walks.json`).
- `plate-walk-{east,west}.png` at 1x/8x plus cadence GIFs; the cape/collar stay visible through the steps.

### Gait vs movement speed (#4670)

The correct test is world-space, not matching sole coordinates: with `speed=0.05` s per movement frame, 4 px per advance
and 0.15 s (9 ticks) per walk frame, an actor advances **12 px per animation frame**, so a planted toe's screen x must
move by **-12 px** between contact and passing. `proof/gait-world-speed.json` measures the current pairs: world slides
range roughly **14-24 px** (for example Darren east A->C +14, B->D +14; Destiny east A->C +2, B->D +16), so the gait is
**not** speed-synchronised. The earlier "equal sole x" target was wrong for a moving sprite; #4670 remains open.

### Speed-relation result (#4670)

Because the actor speed can be chosen, `proof/gait-speed-relation.json` solves the required advance per stance pair.
It shows the pairs disagree or even require a **negative** advance (the foot moves with the body, not against it):
Darren east needs −2 px/frame on both pairs (negative is impossible for an east mover); Darren west needs 3 and 10 px;
Destiny east needs 10 and −4 px; Destiny west needs 2 and 12 px. No single actor speed makes both pairs world-stable,
so the fix must be a native redraw of the planted foot/leg (contact forward, pass back), not a speed or frame-shift hack.

### Actual clip timing verification (#4670)

The walk ANMs were read back with `readAnimation`: each has **4 frames at 0.15 s**; `secondsToTicks` gives 9 ticks/frame
and `ticksPerAdvance(0.05, 0)` gives 3, so the actor advances **12 px per frame** (engine R-50 confirms 4 px/advance).
Leading-foot world slides (`gait-verification.json`): Darren east **1/1 px**; Darren west −9/−2; Destiny east 6/1;
Destiny west −10/0. The east shift is correct treadmill motion; the remaining west/Destiny pair differences need native
tuning.

## Next (only after independent review)

South/north walk cycles and installation into `Misc/`/manifest are still pending. No family manifest or project wiring
until the design rights and the complete set are accepted.

### Pair tuning applied

Bottom-band planted-foot courses adjusted per pair so every direction is world-stable within 1 px; the tuned frames keep 1 px side margins. See `gait-verification.json`.
