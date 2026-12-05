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
- Battle stances and walk cycles remain a separate slice.

## Next (only after independent review)

Side/rear turnaround, then pose animation as a separate reviewed slice. Any turnaround keeps the high collar and the
cape silhouette from this front view. No family manifest, `Misc/` clip or project
wiring until the design and rights are accepted.
