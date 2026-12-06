# Candidate: Destiny front design (proposal for review)

One front-facing design exploration for **Destiny**, the friend who sends the hero the main objective. This is a
**proposal**, not an accepted or shipped design; nothing is wired into the family or a project. Hero and Mum are
untouched.

## Established vs proposed

- **Established by the story:** Destiny is the friend who sends the main objective; the name and role are set. No
  appearance, ancestry or class is established.
- **Proposed here:** a friendly school-age friend/messenger: teal casual jacket over a cream shirt, dark trousers, brown
  shoes, and one canvas satchel with a sealed envelope peeking out. Normal rounded ears; no horns, tail, weapon, robe,
  armour or text. The design asserts **no ancestry and no class**.
- Deliberately distinct from Pip (orange jacket, shield patch, green flask) and from the supplied Hero/Mum.

## Call record (v2, final)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-destiny2 -i <hero atlas> -i <mum atlas> -i <Pip source-v2.png> - < prompt-front.txt`
- Session `01a246f3-8df2-7ad0-ab8a-e381d7c96a55`; the log records no `unable to read referenced image`, so the inputs
  were loaded for this call.
- Prompt `prompt-front.txt`; output `source-front.png` 1210×1300 RGB.
- Change from v1 after review: long side ponytail and a longer belted messenger coat replace the bob-and-cropped-jacket
  silhouette, and the phone and sealed envelope are visible in the hands. `pip-vs-destiny.png` is the side-by-side.

## Superseded v1 (evidence only)

`prompt-front-v1.txt`, `source-front-v1.png`, session `01a246ed…`: too close to Pip (same cropped jacket and short
tousled hair). The historical prompt text is kept **unchanged**, including its "school-age" wording. That wording was a
prompt mistake, not a design decision: the role is an old schoolfriend, no age is asserted by the design or this
record, and future prompts avoid age wording.
- Agent model `gpt-6.1-terra`; image backend reported as `gpt-image` (exact version not exposed).
- Terms: OpenAI Terms of Use, effective 2026-01-01 ("Ownership of content"). No ownership or clearance is claimed
  beyond that text.

## Derivation

`derive-frames.py --tolerance 40 --body-height 55 --cell 32x64`: flood-keyed background, premultiplied Lanczos to a
**55 px body** matching the supplied cast, binary alpha, baseline row 62. Bbox `(4,8)-(27,63)`, 4 px side margins, no
stray pure-white pixels.

`plate-cast.png` shows Hero, Mum, Pip and Destiny at **1× and 8×**; `pip-vs-destiny.png` isolates the two companions. The finish is still softer than the supplied cast;
no exact match is claimed.

## Margin note (review)

The phone-side of the derived front cel reaches x=1, a 1 px margin. Any walk/battle animation must keep room for the
phone (or a pose that brings it inward); do not crop it at the cell edge.

## Envelope state (review fix)

The held envelope was removed from the south idle and the four walk cels (pixels filled with hand/coat colours; no
white or red remnants), so the prop is **stowed** during locomotion and in the side/rear views; the story pose shows it
tucked in the coat as the stowed state. Tracked as **#4669**; walk/idle ANMs and plates were rebuilt.

## South walk and runtime ANMs (corrected pairing)

- Redrawn walk sheet session `01a24706…` (`prompt-walk.txt`, `source-walk.png`); frames derived with `--split 4
  --body-height 55`, giving four 32x64 cels at baseline 62 with 2 px side margins (phone clearance).
- **Same-foot pairs, not coordinate matching:** the generated second and third poses were swapped into the cycle so
  A/C share the left-foot stance (planted sole screen-right at x 14..19) and B/D share the right-foot stance (planted
  sole screen-left at x 9..15 and 10..16). No manual pixel shift; the earlier shifted-D hack was discarded.
- **Phone in one hand:** the phone is held in the viewer-left hand in all four poses (the envelope in the other);
  checked visually in `plate-walk-cycle.png` and the 1x GIF.
- Runtime assets: `candidate-walk-south.anm` (4 frames, 0.15 s) and `candidate-idle-south.anm`, written with the project
  writer and read back (`destiny-anim.json`). `plate-walk-cadence.gif` (150 ms) shows the actual 1x gait.
- Measured: head-centre drift 0.98 px; sole left delta A/C 0, B/D -1 px; side margins 2 px. This is a real pairing, not
  a numeric-only re-pin; #4668 stays open until independent visual review of the 1x gait.
- East/west/north walk cycles and recursive story animation remain.

## East, west and north walks

- Sessions `01a24718…` (east), `01a24719…` (west) and `01a2471a…` (north), prompts `prompt-walk-{east,west,north}.txt`,
  sources `source-walk-*`. Four poses per direction at 32x64, ~55 px body, baseline 62, margins 2-6 px.
- ANMs `candidate-walk-{east,west,north}.anm` at 0.15 s, written and read back (`destiny-walks.json`); plates
  `plate-walk-{east,west,north}.png` and cadence GIFs.
- The east/west second contact and pass were redrawn with far-leg-leading shading after review read the contacts as
  near-identical (sessions `01a24723…`/`01a24724…`); profile footfall pairing stays under review, the phone remains in
  the same hand and the envelope stays stowed.

### Gait vs movement speed (#4670)

The correct test is world-space, not matching sole coordinates: with `speed=0.05` s per movement frame, 4 px per advance
and 0.15 s (9 ticks) per walk frame, an actor advances **12 px per animation frame**, so a planted toe's screen x must
move by **-12 px** between contact and passing. `proof/gait-world-speed.json` measures the current pairs: world slides
range roughly **14-24 px** (for example Darren east A->C +14, B->D +14; Destiny east A->C +2, B->D +16), so the gait is
**not** speed-synchronised. The earlier "equal sole x" target was wrong for a moving sprite; #4670 remains open.

### Stride redraw attempt (east)

A redraw explicitly asking for a 12-px treadmill stride was generated (`source-walk-east-stride.png`, session
`01a2472f…`). Measurement: the contact/pass sole left edges moved 5→6 px, not the required -12 px, so the sheet is
**not used**; the previous east walk stays. #4670 remains open.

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

Side/rear turnaround, then walk and battle poses as reviewed slices. No family manifest, `Misc/` clip or project wiring
until the design and the rights are accepted.

### Pair tuning applied

Bottom-band planted-foot courses adjusted per pair so every direction is world-stable within 1 px; the tuned frames keep 1 px side margins. See `gait-verification.json`.

## Clean C/D redraw

Destiny east C and D and west C were regenerated as clean full silhouettes with the planted rear boot connected through a shin and coat hem, then shifted so contact points stay at the tuned values. Plates rebuilt; see `gait-verification.json`.

## Alternate support legs

Destiny east C is rear-planted with the front knee raised and east D is front-planted with the rear knee raised; both are palette-mapped to the A/B colours. See `plate-walk-east-1x.png` for the 1x alternation check.

## Same-boot tracking

`proof/gait-boot-track.json` follows the front and rear boots across A/C/B/D. East planted same-boot centres move at most 1.5 px between planted frames at the assumed 12 px advance; the earlier leading-pixel figure mixed different boots. West shows larger residuals and stays open.
