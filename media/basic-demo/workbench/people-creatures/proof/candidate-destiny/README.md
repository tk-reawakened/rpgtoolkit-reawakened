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

## South walk and runtime ANMs (slice; B->D sole limitation)

- Walk sheet session `01a246fd…` (`prompt-walk.txt`, `source-walk.png`); frames derived with `--split 4 --body-height 55`,
  giving A/C/B/D at 32x64, baseline 62. Side margins are 4-5 px, so the phone keeps clearance.
- Runtime assets: `candidate-walk-south.anm` (4 frames, 0.15 s) and `candidate-idle-south.anm` (the front cel, 0.15 s),
  both written with the project writer and read back with `readAnimation` (`destiny-anim.json`).
- `plate-walk-cycle.png` (1x/8x) and `plate-walk-cadence.gif` (150 ms/frame) show the slice.
- Measured (`walk-cadence.json`): head top drift 0 px, head-centre drift **0.99 px**; sole left-edge delta A->C **-1 px**,
  **B->D 0 px**. The B->D slide was fixed by a cel-level cleanup: rows 52-63 of the D frame were shifted +4 px so its
  planted sole matches B; the head/body, phone and coat are unchanged and the pre-clean cel is kept. #4668 stays open
  until this is reviewed and merged. East/west/north directions and story poses remain.
- These ANMs are candidate proof assets under `proof/`; nothing is installed in `Misc/` or the manifest.

## Next (only after independent review)

Side/rear turnaround, then walk and battle poses as reviewed slices. No family manifest, `Misc/` clip or project wiring
until the design and the rights are accepted.
